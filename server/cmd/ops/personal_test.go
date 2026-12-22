package main

import (
	"context"
	"testing"

	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/softmato/hostelpalika/server/internal/platform/config"
	"github.com/softmato/hostelpalika/server/internal/platform/crypto"
	appmongo "github.com/softmato/hostelpalika/server/internal/platform/mongo"
)

const oldKey, newKey, financeKey = "the old key", "the new key", "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE="

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func raw(doc bson.D) bson.Raw { return must(bson.Marshal(doc)) }

func rotationRows() map[string]bson.D {
	old := must(crypto.NewPersonal(oldKey))
	seal := func(s string) string { return must(old.Encrypt([]byte(s))) }
	hostel := bson.NewObjectID()
	finance := must(crypto.MasterKeys(financeKey, ""))
	number := must(crypto.EncryptSecret("9812345678", crypto.Scope{HostelID: hostel.Hex(), Purpose: "PAYOUT_ACCOUNT_NUMBER"}, finance[0]))
	return map[string]bson.D{
		"userresidentprofiles": {{Key: "encryptedData", Value: seal(`{"primaryEmail":"Asha@Example.com","primaryPhone":"+977 981-234-5678"}`)},
			{Key: "primaryEmailHash", Value: old.LookupHash("asha@example.com")}, {Key: "primaryPhoneHash", Value: old.LookupHash("phone:9812345678")}},
		"existingresidentlists": {{Key: "rows", Value: bson.A{bson.D{{Key: "name", Value: "v1.not.sealed.text"}}, bson.D{{Key: "detailsData", Value: seal(`{"a":1}`)}}}}},
		"hostelpayoutaccounts":  {{Key: "hostelId", Value: hostel}, {Key: "method", Value: "ESEWA"}, {Key: "number", Value: number}, {Key: "numberLookup", Value: old.LookupHash("payout:ESEWA:9812345678")}},
	}
}

func rotation(previous string) personalRotation {
	return personalRotation{current: must(crypto.NewPersonal(newKey)), both: must(crypto.NewPersonal(newKey, previous)), finance: must(crypto.MasterKeys(financeKey, ""))}
}

func TestPersonalRotationPlan(t *testing.T) {
	fresh := must(crypto.NewPersonal(newKey))
	rows := rotationRows()
	r := rotation(oldKey)

	_, set, problems := r.plan("userresidentprofiles", raw(rows["userresidentprofiles"]))
	got := raw(set)
	if len(problems) > 0 || strOf(got, "primaryEmailHash") != fresh.LookupHash("asha@example.com") || strOf(got, "primaryPhoneHash") != fresh.LookupHash("phone:9812345678") {
		t.Fatalf("profile: %v %v", set, problems)
	}
	if _, err := fresh.Decrypt(strOf(got, "encryptedData")); err != nil {
		t.Error("the new key alone does not open the profile:", err)
	}
	// Once moved there is nothing left to do.
	if _, again, problems := r.plan("userresidentprofiles", got); len(again) > 0 || len(problems) > 0 {
		t.Errorf("second run: %v %v", again, problems)
	}

	_, set, _ = r.plan("existingresidentlists", raw(rows["existingresidentlists"]))
	if len(set) != 1 || set[0].Key != "rows.1.detailsData" {
		t.Errorf("nested row: %v", set)
	}
	_, set, _ = r.plan("hostelpayoutaccounts", raw(rows["hostelpayoutaccounts"]))
	if len(set) != 1 || set[0].Value != fresh.LookupHash("payout:ESEWA:9812345678") {
		t.Errorf("payout: %v", set)
	}
	// Without the old key a value is reported, never replaced.
	if _, set, problems := rotation("").plan("userresidentprofiles", raw(rows["userresidentprofiles"])); len(set) > 0 || len(problems) != 1 {
		t.Errorf("no previous key: %v %v", set, problems)
	}
}

func TestRotatePersonalKey(t *testing.T) {
	ctx := context.Background()
	client, db, err := appmongo.Connect(ctx, "mongodb://127.0.0.1:27018/hostelpalika_personalkey?directConnection=true")
	if err != nil {
		t.Skip("local Mongo not running:", err)
	}
	defer func() { _ = db.Drop(ctx); _ = client.Disconnect(ctx) }()
	_ = db.Drop(ctx)
	for coll, doc := range rotationRows() {
		if _, err := db.Collection(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
	}
	run := func(previous string, args ...string) error {
		return rotatePersonalKey(ctx, env{&config.Config{Crypto: config.Crypto{PersonalDataKey: newKey, PersonalDataKeyPrev: previous, FinanceMasterKey: financeKey}}, db}, args)
	}
	if err := run(oldKey); err != nil {
		t.Fatal(err)
	}
	if err := run(""); err == nil {
		t.Fatal("counting wrote something: the new key alone opened every row")
	}
	if err := run(oldKey, "-apply"); err != nil {
		t.Fatal(err)
	}
	if err := run(""); err != nil {
		t.Fatal("the new key alone does not open every row:", err)
	}
}
