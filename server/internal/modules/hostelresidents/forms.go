package hostelresidents

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"github.com/softmato/hostelpalika/server/internal/modules/notifications"
	"io"
	"net/http"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"github.com/softmato/hostelpalika/server/internal/modules/hostelrooms"
	"github.com/softmato/hostelpalika/server/internal/platform/authz"
	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/qr"
)

// formsShown is how many waiting forms the list sends; the count stays exact past it.
const formsShown = 300

func formErr(msg, code string, status int) *httpx.Error {
	return httpx.NewError(status, code, msg, nil)
}

type formLink struct {
	ID                  bson.ObjectID `bson:"_id"`
	Enabled             bool          `bson:"enabled"`
	GuardianDocRequired bool          `bson:"guardianDocRequired"`
	Token               string        `bson:"token"`
}

// formURL is admissionFormUrl.
func (s *Service) formURL(ctx context.Context, hostel bson.ObjectID, token string) string {
	return s.site(ctx, hostel) + "/join/apply/" + token
}

// linkOf finds the hostel's Form QR link, making it when there is none.
func (s *Service) linkOf(ctx context.Context, hostel bson.ObjectID, p *authz.Principal) (*formLink, error) {
	coll := s.DB.Collection("admissionformlinks")
	var l formLink
	err := coll.FindOne(ctx, bson.D{{Key: "hostelId", Value: hostel}}).Decode(&l)
	if err == nil {
		return &l, nil
	}
	if !errors.Is(err, mongo.ErrNoDocuments) {
		return nil, err
	}
	raw := make([]byte, 9)
	_, _ = rand.Read(raw)
	at := now()
	l = formLink{ID: bson.NewObjectID(), Enabled: true, Token: base64.RawURLEncoding.EncodeToString(raw)}
	_, err = coll.InsertOne(ctx, bson.D{{Key: "_id", Value: l.ID}, {Key: "hostelId", Value: hostel}, {Key: "token", Value: l.Token}, {Key: "enabled", Value: true},
		{Key: "guardianDocRequired", Value: false}, {Key: "createdBy", Value: hostelrooms.UserID(p)}, {Key: "createdAt", Value: at}, {Key: "updatedAt", Value: at}, {Key: "__v", Value: 0}})
	if mongo.IsDuplicateKeyError(err) {
		err = coll.FindOne(ctx, bson.D{{Key: "hostelId", Value: hostel}}).Decode(&l)
	}
	if err != nil {
		return nil, err
	}
	return &l, nil
}

// FormLink is getAdmissionFormLink.
func (s *Service) FormLink(ctx context.Context, hostel bson.ObjectID, p *authz.Principal) (ordered.Map, error) {
	l, err := s.linkOf(ctx, hostel, p)
	if err != nil {
		return nil, err
	}
	url := s.formURL(ctx, hostel, l.Token)
	var qrData any
	if d, err := qr.DataURL(url, qr.Options{Width: 480, Margin: 1, SetMargin: true}); err == nil {
		qrData = d
	}
	var h struct {
		Name    string `bson:"name"`
		Contact struct {
			Phone string `bson:"phone"`
		} `bson:"contact"`
		Location struct{ Address, Area, City string } `bson:"location"`
	}
	_ = s.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: hostel}}, options.FindOne().SetProjection(bson.D{
		{Key: "name", Value: 1}, {Key: "contact.phone", Value: 1}, {Key: "location.address", Value: 1}, {Key: "location.area", Value: 1}, {Key: "location.city", Value: 1}})).Decode(&h)
	address := h.Location.Address
	if address == "" {
		address = joinNonEmpty(", ", h.Location.Area, h.Location.City)
	}
	// The printed card: the hostel's own logo only when it has one (Custom Branding).
	var logo, logoData any
	if s.Mail != nil && s.Mail.Branding != nil {
		if b := s.Mail.Branding(ctx, hostel.Hex()); b != nil && b.LogoURL != "" {
			logo = b.LogoURL
			if d := inlineImage(ctx, b.LogoURL); d != "" {
				logoData = d
			}
		}
	}
	return ordered.Map{{Key: "address", Value: address}, {Key: "enabled", Value: l.Enabled}, {Key: "guardianDocRequired", Value: l.GuardianDocRequired}, {Key: "hostelName", Value: h.Name},
		{Key: "logoDataUrl", Value: logoData}, {Key: "logoUrl", Value: logo}, {Key: "phone", Value: h.Contact.Phone}, {Key: "qrDataUrl", Value: qrData}, {Key: "url", Value: url}}, nil
}

const logoMaxBytes = 2 << 20

// inlineImage is the logo's bytes as a data: URL, so Download draws it without
// asking the storage host for leave; "" when it fails, is not an image or is too big.
func inlineImage(ctx context.Context, url string) string {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return ""
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return ""
	}
	defer res.Body.Close()
	kind := res.Header.Get("Content-Type")
	if res.StatusCode != http.StatusOK || !strings.HasPrefix(kind, "image/") {
		return ""
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, logoMaxBytes+1))
	if err != nil || len(body) > logoMaxBytes {
		return ""
	}
	return "data:" + kind + ";base64," + base64.StdEncoding.EncodeToString(body)
}

func joinNonEmpty(sep string, parts ...string) string {
	out := ""
	for _, p := range parts {
		if p == "" {
			continue
		}
		if out != "" {
			out += sep
		}
		out += p
	}
	return out
}

func (s *Service) hostelNameOr(ctx context.Context, hostel bson.ObjectID, def string) string {
	var h struct {
		Name string `bson:"name"`
	}
	_ = s.DB.Collection("hostels").FindOne(ctx, bson.D{{Key: "_id", Value: hostel}}, options.FindOne().SetProjection(bson.D{{Key: "name", Value: 1}})).Decode(&h)
	if h.Name == "" {
		return def
	}
	return h.Name
}

// FormSettings is updateAdmissionFormSettings.
func (s *Service) FormSettings(ctx context.Context, hostel bson.ObjectID, guardianDoc bool, p *authz.Principal) (ordered.Map, error) {
	if _, err := s.linkOf(ctx, hostel, p); err != nil {
		return nil, err
	}
	if _, err := s.DB.Collection("admissionformlinks").UpdateOne(ctx, bson.D{{Key: "hostelId", Value: hostel}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "guardianDocRequired", Value: guardianDoc}, {Key: "updatedAt", Value: now()}}}}); err != nil {
		return nil, err
	}
	return s.FormLink(ctx, hostel, p)
}

type formUpload struct {
	FileAssetID bson.ObjectID `bson:"fileAssetId"`
	Kind        string        `bson:"kind"`
}

type formDoc struct {
	ID           bson.ObjectID  `bson:"_id"`
	DetailsData  *string        `bson:"detailsData"`
	Documents    []formUpload   `bson:"documents"`
	Email        string         `bson:"email"`
	FirstName    string         `bson:"firstName"`
	HostelID     bson.ObjectID  `bson:"hostelId"`
	LastName     string         `bson:"lastName"`
	Phone        string         `bson:"phone"`
	PhotoAssetID *bson.ObjectID `bson:"photoAssetId"`
	ResidentID   *bson.ObjectID `bson:"residentId"`
	ResidentType string         `bson:"residentType"`
	LivesHere    bool           `bson:"livesHere"`
	RoomNote     string         `bson:"roomNote"`
	Status       string         `bson:"status"`
	SubmittedAt  time.Time      `bson:"submittedAt"`
	UserID       *bson.ObjectID `bson:"userId"`
}

func (s *Service) formView(f *formDoc) ordered.Map {
	docs := make([]ordered.Map, 0, len(f.Documents))
	for _, d := range f.Documents {
		label, ok := documentLabels[d.Kind]
		if !ok {
			label = d.Kind
		}
		docs = append(docs, ordered.Map{{Key: "assetId", Value: d.FileAssetID.Hex()}, {Key: "kind", Value: d.Kind}, {Key: "label", Value: label}})
	}
	var photo, rid any
	if f.PhotoAssetID != nil {
		photo = "/api/v1/hostel-admin/residents/admission-forms/" + f.ID.Hex() + "/photo?v=" + f.PhotoAssetID.Hex()
	}
	if f.ResidentID != nil {
		rid = f.ResidentID.Hex()
	}
	return ordered.Map{{Key: "details", Value: s.openDetails(f.DetailsData)}, {Key: "documents", Value: docs}, {Key: "email", Value: f.Email}, {Key: "firstName", Value: f.FirstName},
		{Key: "id", Value: f.ID.Hex()}, {Key: "lastName", Value: f.LastName}, {Key: "phone", Value: f.Phone}, {Key: "photo", Value: photo}, {Key: "residentId", Value: rid},
		{Key: "residentType", Value: f.ResidentType}, {Key: "status", Value: f.Status}, {Key: "submittedAt", Value: httpx.ISO(f.SubmittedAt)},
		{Key: "livesHere", Value: f.LivesHere}, {Key: "roomNote", Value: f.RoomNote}}
}

// Forms is listAdmissionForms.
func (s *Service) Forms(ctx context.Context, hostel bson.ObjectID) (ordered.Map, error) {
	cur, err := s.DB.Collection("admissionforms").Find(ctx, bson.D{{Key: "hostelId", Value: hostel}, {Key: "status", Value: "PENDING"}},
		options.Find().SetSort(bson.D{{Key: "submittedAt", Value: -1}}).SetLimit(formsShown))
	if err != nil {
		return nil, err
	}
	var rows []formDoc
	if err := cur.All(ctx, &rows); err != nil {
		return nil, err
	}
	out := make([]ordered.Map, 0, len(rows))
	for i := range rows {
		out = append(out, s.formView(&rows[i]))
	}
	waiting := int64(len(rows))
	if len(rows) == formsShown {
		if waiting, err = s.DB.Collection("admissionforms").CountDocuments(ctx, bson.D{{Key: "hostelId", Value: hostel}, {Key: "status", Value: "PENDING"}}); err != nil {
			return nil, err
		}
	}
	return ordered.Map{{Key: "forms", Value: out}, {Key: "waiting", Value: waiting}}, nil
}

func (s *Service) findForm(ctx context.Context, hostel bson.ObjectID, id string) (*formDoc, error) {
	notFound := formErr("That form was not found.", "ADMISSION_FORM_NOT_FOUND", http.StatusNotFound)
	fid, err := bson.ObjectIDFromHex(id)
	if err != nil || len(id) != 24 {
		return nil, notFound
	}
	var f formDoc
	err = s.DB.Collection("admissionforms").FindOne(ctx, bson.D{{Key: "_id", Value: fid}, {Key: "hostelId", Value: hostel}}).Decode(&f)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, notFound
	}
	return &f, err
}

// Form is getAdmissionForm.
func (s *Service) Form(ctx context.Context, hostel bson.ObjectID, id string) (ordered.Map, error) {
	f, err := s.findForm(ctx, hostel, id)
	if err != nil {
		return nil, err
	}
	return s.formView(f), nil
}

// DeclineForm is declineAdmissionForm.
func (s *Service) DeclineForm(ctx context.Context, hostel bson.ObjectID, id string, p *authz.Principal) (ordered.Map, error) {
	f, err := s.findForm(ctx, hostel, id)
	if err != nil {
		return nil, err
	}
	if _, err := s.DB.Collection("admissionforms").UpdateOne(ctx, bson.D{{Key: "_id", Value: f.ID}, {Key: "status", Value: "PENDING"}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "decidedAt", Value: now()}, {Key: "decidedBy", Value: hostelrooms.UserID(p)}, {Key: "status", Value: "DECLINED"}, {Key: "updatedAt", Value: now()}}}}); err != nil {
		return nil, err
	}
	s.settleForm(ctx, f.ID.Hex(), "decline")
	return ordered.Map{{Key: "ok", Value: true}}, nil
}

// settleForm takes an answered admission form out of every staff member's Needs action.
func (s *Service) settleForm(ctx context.Context, formID, key string) {
	if s.Notify != nil {
		s.Notify.SettleAction(ctx, "RESIDENT", bson.D{{Key: "formId", Value: formID}, {Key: "type", Value: notifications.AdmissionFormTyp}}, key)
	}
}

// FormPhoto is readAdmissionFormPhoto.
func (s *Service) FormPhoto(ctx context.Context, hostel bson.ObjectID, id string) (photoStream, string, error) {
	f, err := s.findForm(ctx, hostel, id)
	if err != nil {
		return nil, "", err
	}
	if f.PhotoAssetID == nil {
		return nil, "", formErr("That form has no photo.", "PHOTO_MISSING", http.StatusNotFound)
	}
	return s.streamAsset(ctx, *f.PhotoAssetID)
}

// formSubmitter is admissionFormSubmitter.
func (s *Service) formSubmitter(ctx context.Context, hostel bson.ObjectID, id string) *bson.ObjectID {
	fid, err := bson.ObjectIDFromHex(id)
	if err != nil || len(id) != 24 {
		return nil
	}
	var f formDoc
	if s.DB.Collection("admissionforms").FindOne(ctx, bson.D{{Key: "_id", Value: fid}, {Key: "hostelId", Value: hostel}}, options.FindOne().SetProjection(bson.D{{Key: "userId", Value: 1}})).Decode(&f) != nil {
		return nil
	}
	return f.UserID
}

// markFormAdded is markAdmissionFormAdded.
func (s *Service) markFormAdded(ctx context.Context, hostel bson.ObjectID, id string, resident bson.ObjectID, p *authz.Principal) error {
	fid, err := bson.ObjectIDFromHex(id)
	if err != nil || len(id) != 24 {
		return nil
	}
	by := hostelrooms.UserID(p)
	var f formDoc
	err = s.DB.Collection("admissionforms").FindOneAndUpdate(ctx, bson.D{{Key: "_id", Value: fid}, {Key: "hostelId", Value: hostel}, {Key: "status", Value: "PENDING"}},
		bson.D{{Key: "$set", Value: bson.D{{Key: "decidedAt", Value: now()}, {Key: "decidedBy", Value: by}, {Key: "residentId", Value: resident}, {Key: "status", Value: "ADDED"}, {Key: "updatedAt", Value: now()}}}}).Decode(&f)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil
	}
	if err != nil {
		return err
	}
	s.settleForm(ctx, id, "add")
	if f.PhotoAssetID != nil {
		if _, err := s.DB.Collection("residents").UpdateOne(ctx, bson.D{{Key: "_id", Value: resident}, {Key: "photoAssetId", Value: nil}}, bson.D{{Key: "$set", Value: bson.D{{Key: "photoAssetId", Value: *f.PhotoAssetID}}}}); err != nil {
			return err
		}
	}
	return s.saveDocuments(ctx, resident, hostel, f.Documents, by)
}

// saveDocuments is saveResidentDocuments.
func (s *Service) saveDocuments(ctx context.Context, resident, hostel bson.ObjectID, docs []formUpload, by bson.ObjectID) error {
	if len(docs) == 0 {
		return nil
	}
	rows := make([]any, 0, len(docs))
	at := now()
	for _, d := range docs {
		rows = append(rows, bson.D{{Key: "_id", Value: bson.NewObjectID()}, {Key: "residentId", Value: resident}, {Key: "hostelId", Value: hostel}, {Key: "documentType", Value: d.Kind},
			{Key: "fileAssetId", Value: d.FileAssetID}, {Key: "uploadedBy", Value: by}, {Key: "uploadedAt", Value: at}, {Key: "createdAt", Value: at}, {Key: "updatedAt", Value: at}, {Key: "__v", Value: 0}})
	}
	_, err := s.DB.Collection("residentdocuments").InsertMany(ctx, rows)
	return err
}

// AddDocuments is addResidentDocuments: staff upload a scan for a resident. A new
// scan of a kind replaces the old one, so the file holds one of each.
func (s *Service) AddDocuments(ctx context.Context, id string, docs []Upload, p *authz.Principal) (ordered.Map, error) {
	r, err := s.find(ctx, id, p, "")
	if err != nil {
		return nil, err
	}
	_, scans, err := s.claimUploads(ctx, CreateIn{Documents: docs}, r.HostelID)
	if err != nil {
		return nil, err
	}
	kinds := bson.A{}
	for _, d := range scans {
		kinds = append(kinds, d.Kind)
	}
	if _, err := s.DB.Collection("residentdocuments").DeleteMany(ctx, bson.D{{Key: "residentId", Value: r.ID}, {Key: "documentType", Value: bson.D{{Key: "$in", Value: kinds}}}}); err != nil {
		return nil, err
	}
	if err := s.saveDocuments(ctx, r.ID, r.HostelID, scans, hostelrooms.UserID(p)); err != nil {
		return nil, err
	}
	return s.Get(ctx, id, "", p)
}
