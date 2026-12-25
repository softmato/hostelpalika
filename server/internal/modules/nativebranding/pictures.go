package nativebranding

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/files"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/nativebrand"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/storage"
	"github.com/softmato/hostelpalika/server/internal/platform/valid"
)

// The logo and icon of a package somebody is still building, on our page (no account) or in a
// portal. They wait in the public bucket under their own prefix, so the package's file holds
// their address and not their bytes. Who uploaded one can take it back with its claim token; one
// that was never sent to us is deleted after pictureWaits.
const (
	picturePrefix = "native-pictures"
	pictureMax    = 1 << 20 // the page sends 1024px WebP
	pictureWaits  = 30 * 24 * time.Hour
	pictureSweep  = 200
)

var pictureTypes = []string{"image/jpeg", "image/png", "image/webp"}

// pictureClaims signs with a secret of its own: this token opens nothing but its picture.
func (h *Handler) pictureClaims() files.Claims {
	return files.Claims{Secret: h.Secret + ":" + picturePrefix}
}

// addPicture is POST /public/native-pictures.
func (h *Handler) addPicture(c *gin.Context) {
	err := h.Limiter.Check(c, "native-picture", 10, time.Minute)
	if err == nil {
		err = h.Limiter.Check(c, "native-picture-day", 40, 24*time.Hour)
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	bad := httpx.NewError(http.StatusUnprocessableEntity, "INVALID_PICTURE", "Use a JPG, PNG or WebP picture up to 1 MB.", nil)
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, pictureMax+16<<10)
	header, err := c.FormFile("file")
	if err != nil || header.Size > pictureMax {
		httpx.Fail(c, bad)
		return
	}
	mime := strings.ToLower(strings.TrimSpace(header.Header.Get("Content-Type")))
	f, err := header.Open()
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	defer f.Close()
	buf, err := io.ReadAll(f)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if !slices.Contains(pictureTypes, mime) || storage.ContentTypeMismatch(mime, buf) != "" {
		httpx.Fail(c, bad)
		return
	}
	bucket, err := h.R2.PublicBucket()
	key := h.R2.GenerateFileKey(picturePrefix, "picture."+strings.TrimPrefix(mime, "image/"))
	var url string
	if err == nil {
		url, err = h.R2.PublicURL(key)
	}
	if err == nil {
		err = h.R2.Put(c, bucket, key, buf, mime, "")
	}
	id, now := bson.NewObjectID(), h.now()
	if err == nil {
		_, err = h.DB.Collection("fileassets").InsertOne(c, bson.D{{Key: "_id", Value: id}, {Key: "accessLevel", Value: "PUBLIC"}, {Key: "bucket", Value: bucket}, {Key: "fileName", Value: "picture"}, {Key: "key", Value: key},
			{Key: "mimeType", Value: mime}, {Key: "sizeBytes", Value: len(buf)}, {Key: "status", Value: "ACTIVE"}, {Key: "storageProvider", Value: "CLOUDFLARE_R2"}, {Key: "uploadCompletedAt", Value: now},
			{Key: "variants", Value: bson.A{}}, {Key: "isDeleted", Value: false}, {Key: "createdAt", Value: now}, {Key: "updatedAt", Value: now}, {Key: "__v", Value: 0}})
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	httpx.Write(c, http.StatusCreated, gin.H{"claimToken": h.pictureClaims().Issue(id.Hex()), "fileAssetId": id.Hex(), "url": url}, "Picture added")
}

type waitingPicture struct {
	ID     bson.ObjectID `bson:"_id"`
	Bucket string        `bson:"bucket"`
	Key    string        `bson:"key"`
}

// waitingPictures finds pictures under our prefix, by the index on `key`.
func (h *Handler) waitingPictures(more ...bson.E) bson.D {
	prefix := h.R2.UnderRoot(picturePrefix) + "/"
	return append(bson.D{{Key: "key", Value: bson.D{{Key: "$gte", Value: prefix}, {Key: "$lt", Value: prefix + "~"}}}}, more...)
}

// pictureUsed says whether a request or a client has it: then it is the hostel's, not a draft's.
func (h *Handler) pictureUsed(ctx context.Context, id bson.ObjectID) (bool, error) {
	for coll, field := range map[string]string{inbox: "nativePackage", nativebrand.Collection: "brand"} {
		err := h.DB.Collection(coll).FindOne(ctx, bson.D{{Key: "$or", Value: bson.A{bson.D{{Key: field + ".iconAssetId", Value: id}}, bson.D{{Key: field + ".logoAssetId", Value: id}}}}},
			options.FindOne().SetProjection(bson.D{{Key: "_id", Value: 1}})).Err()
		if err == nil || !errors.Is(err, mongo.ErrNoDocuments) {
			return err == nil, err
		}
	}
	return false, nil
}

// dropPicture deletes one nobody uses, the stored file first: a row left behind is swept again.
func (h *Handler) dropPicture(ctx context.Context, row waitingPicture) (bool, error) {
	used, err := h.pictureUsed(ctx, row.ID)
	if err != nil || used {
		return false, err
	}
	if err := h.R2.Delete(ctx, row.Bucket, row.Key); err != nil {
		return false, err
	}
	_, err = h.DB.Collection("fileassets").DeleteOne(ctx, bson.D{{Key: "_id", Value: row.ID}})
	return err == nil, err
}

// removePicture is DELETE /public/native-pictures/:id, for whoever has its token. One that is
// already sent to us stays, and says so with `removed`.
func (h *Handler) removePicture(c *gin.Context) {
	if err := h.Limiter.Check(c, "native-picture-remove", 20, time.Minute); err != nil {
		httpx.Fail(c, err)
		return
	}
	body, err := valid.Body(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	token, _ := valid.NewForm(body).Str("claimToken", valid.S{Trim: true, Min: 10, Max: 200})
	id, err := bson.ObjectIDFromHex(c.Param("id"))
	if err != nil || !h.pictureClaims().Valid(id.Hex(), token) {
		httpx.Fail(c, httpx.NewError(http.StatusNotFound, "PICTURE_NOT_FOUND", "This picture was not found.", nil))
		return
	}
	var row waitingPicture
	err = h.DB.Collection("fileassets").FindOne(c, h.waitingPictures(bson.E{Key: "_id", Value: id})).Decode(&row)
	removed := false
	if err == nil {
		removed, err = h.dropPicture(c, row)
	}
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		httpx.Fail(c, err)
		return
	}
	httpx.OK(c, gin.H{"removed": removed}, "Picture removed")
}

// SweepPictures deletes the ones that were never sent, and the ones a hostel replaced before it
// sent its package again. A client's own keep a request's row, so they are found used.
func (h *Handler) SweepPictures(ctx context.Context) (ordered.Map, error) {
	cur, err := h.DB.Collection("fileassets").Find(ctx, h.waitingPictures(bson.E{Key: "createdAt", Value: bson.D{{Key: "$lt", Value: h.now().Add(-pictureWaits)}}}),
		options.Find().SetSort(bson.D{{Key: "key", Value: 1}}))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	removed := 0
	for removed < pictureSweep && cur.Next(ctx) {
		var row waitingPicture
		if err := cur.Decode(&row); err != nil {
			return nil, err
		}
		gone, err := h.dropPicture(ctx, row)
		if err != nil {
			slog.WarnContext(ctx, "Native Branding picture not deleted", "category", "jobs", "asset", row.ID.Hex(), "error", err)
		}
		if gone {
			removed++
		}
	}
	return ordered.Map{{Key: "removed", Value: removed}}, cur.Err()
}
