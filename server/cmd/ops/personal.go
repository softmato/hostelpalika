package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"regexp"
	"strconv"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/modules/hostelresidents"
	"github.com/softmato/hostelpalika/server/internal/platform/crypto"
)

// sealedValue is a personal-data envelope: v1.<12-byte iv>.<16-byte tag>.<ciphertext>.
var sealedValue = regexp.MustCompile(`^v1\.[A-Za-z0-9+/]{16}\.[A-Za-z0-9+/]{22}==\.[A-Za-z0-9+/]+={0,2}$`)

// sealedAt collects every envelope under v by its dotted path, whatever the field is called.
func sealedAt(path string, v bson.RawValue, out map[string]string) {
	if s, ok := v.StringValueOK(); ok {
		if sealedValue.MatchString(s) {
			out[path] = s
		}
		return
	}
	if doc, ok := v.DocumentOK(); ok {
		sealedIn(path+".", doc, out)
		return
	}
	if arr, ok := v.ArrayOK(); ok {
		values, _ := arr.Values()
		for i, item := range values {
			sealedAt(path+"."+strconv.Itoa(i), item, out)
		}
	}
}

func sealedIn(prefix string, doc bson.Raw, out map[string]string) {
	elements, _ := doc.Elements()
	for _, el := range elements {
		sealedAt(prefix+el.Key(), el.Value(), out)
	}
}

// personalRotation moves one row at a time from the previous key to the current one.
type personalRotation struct {
	current, both *crypto.Personal
	finance       []crypto.MasterKey
}

// plan is what a row needs: the values it must still hold, and what replaces
// them. problems are values no configured key opens, which are left alone.
func (r personalRotation) plan(coll string, row bson.Raw) (was, set bson.D, problems []string) {
	move := func(path, old, next string) {
		was, set = append(was, bson.E{Key: path, Value: old}), append(set, bson.E{Key: path, Value: next})
	}
	sealed := map[string]string{}
	sealedIn("", row, sealed)
	for path, old := range sealed {
		if _, err := r.current.Decrypt(old); err == nil {
			continue
		}
		plain, err := r.both.Decrypt(old)
		if err != nil {
			problems = append(problems, path+" opens with no configured key")
			continue
		}
		next, err := r.current.Encrypt(plain)
		if err != nil {
			problems = append(problems, path+": "+err.Error())
			continue
		}
		move(path, old, next)
	}
	// A blind index cannot be turned back, so it is made again from the value it stands for.
	rehash := func(field, value string) {
		if old, ok := row.Lookup(field).StringValueOK(); ok && old != r.current.LookupHash(value) {
			move(field, old, r.current.LookupHash(value))
		}
	}
	switch coll {
	case "userresidentprofiles":
		plain, err := r.both.Decrypt(strOf(row, "encryptedData"))
		if err != nil {
			break // reported above
		}
		var card struct {
			Email string `json:"primaryEmail"`
			Phone string `json:"primaryPhone"`
		}
		if err := json.Unmarshal(plain, &card); err != nil {
			problems = append(problems, "encryptedData is not a profile")
			break
		}
		for _, h := range []struct{ field, value, hashed string }{
			{"primaryEmailHash", card.Email, card.Email},
			{"primaryPhoneHash", card.Phone, "phone:" + hostelresidents.PhoneKey(card.Phone)},
		} {
			if h.value != "" {
				rehash(h.field, h.hashed)
			} else if strOf(row, h.field) != "" {
				problems = append(problems, h.field+" is set but the card has no such value")
			}
		}
	case "hostelpayoutaccounts":
		doc, ok := row.Lookup("number").DocumentOK()
		if !ok {
			break
		}
		var number crypto.Envelope
		if err := bson.Unmarshal(doc, &number); err != nil {
			problems = append(problems, "number is not an envelope")
			break
		}
		plain, err := crypto.DecryptSecret(number, crypto.Scope{HostelID: hexOf(row, "hostelId"), Purpose: "PAYOUT_ACCOUNT_NUMBER"}, r.finance)
		if err != nil {
			problems = append(problems, "number opens with no configured finance key")
			break
		}
		rehash("numberLookup", "payout:"+strOf(row, "method")+":"+plain)
	}
	return was, set, problems
}

// rotatePersonalKey re-encrypts everything sealed under
// PERSONAL_DATA_ENCRYPTION_KEY_PREVIOUS with PERSONAL_DATA_ENCRYPTION_KEY and
// remakes the blind indexes. It only counts until given -apply, and is safe to repeat.
//
// ponytail: it reads the whole database, so no sealed field can be missed by a
// list that went stale; name the collections if that ever takes too long.
func rotatePersonalKey(ctx context.Context, e env, args []string) error {
	fs := flag.NewFlagSet("rotate-personal-key", flag.ContinueOnError)
	apply := fs.Bool("apply", false, "write the changes; without it nothing is written")
	if err := fs.Parse(args); err != nil {
		return err
	}
	keys := e.cfg.Crypto
	current, err := crypto.NewPersonal(keys.PersonalDataKey)
	if err != nil {
		return err
	}
	both, err := crypto.NewPersonal(keys.PersonalDataKey, keys.PersonalDataKeyPrev)
	if err != nil {
		return err
	}
	finance, err := crypto.MasterKeys(keys.FinanceMasterKey, keys.FinanceMasterKeyPrev)
	if err != nil {
		return err
	}
	rotation := personalRotation{current: current, both: both, finance: finance}
	names, err := e.db.ListCollectionNames(ctx, bson.D{{Key: "type", Value: "collection"}, {Key: "name", Value: bson.D{{Key: "$not", Value: bson.Regex{Pattern: `^system\.`}}}}})
	if err != nil {
		return err
	}
	var stale, changed, raced, unreadable int
	for _, name := range names {
		coll := e.db.Collection(name)
		cur, err := coll.Find(ctx, bson.D{})
		if err != nil {
			return err
		}
		found := 0
		for cur.Next(ctx) {
			id := cur.Current.Lookup("_id")
			was, set, problems := rotation.plan(name, cur.Current)
			for _, p := range problems {
				unreadable++
				fmt.Printf("  ! %s %s: %s. Left untouched.\n", name, id, p)
			}
			if len(set) == 0 {
				continue
			}
			found++
			if !*apply {
				continue
			}
			// Matched on the old values, so a save made meanwhile is never overwritten.
			res, err := coll.UpdateOne(ctx, append(bson.D{{Key: "_id", Value: id}}, was...), bson.D{{Key: "$set", Value: set}})
			if err != nil {
				return errors.Join(err, cur.Close(ctx))
			}
			if res.MatchedCount == 0 {
				raced++
			} else {
				changed++
			}
		}
		if err := errors.Join(cur.Err(), cur.Close(ctx)); err != nil {
			return err
		}
		if found > 0 {
			fmt.Printf("%-28s %d row(s) on the previous key\n", name, found)
		}
		stale += found
	}
	fmt.Printf("\nrows on the previous key  %d\nchanged                   %d\nsaved by someone meanwhile %d\nunreadable (left alone)   %d\n", stale, changed, raced, unreadable)
	switch {
	case unreadable > 0:
		fmt.Println("\nSome values open with no configured key. Set the key that sealed them as PERSONAL_DATA_ENCRYPTION_KEY_PREVIOUS and run again.")
		return errFindings
	case raced > 0:
		fmt.Println("\nRun it again for the rows saved meanwhile.")
		return errFindings
	case stale == 0:
		fmt.Println("\nEverything is on the current key.")
	case !*apply:
		fmt.Println("\nNothing was written. Run again with -apply.")
	default:
		fmt.Println("\nDone. Run it once more without -apply: it must report 0 before the previous key is removed.")
	}
	return nil
}
