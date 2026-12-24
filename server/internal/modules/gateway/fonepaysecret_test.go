package gateway

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Fonepay's own worked examples ("Dynamic QR API Documentation" v1.1).
func TestFonepayHMACMatchesTheDocument(t *testing.T) {
	for _, v := range []struct {
		key  string
		in   []string
		want string
	}{
		{"a7e3512f5032480a83137793cb2021dc", []string{"14", "5d76d323-d1f6", "NBQM", "test1", "test2"}, "5ae718032328ae5615fa4694dfbf3ecd13432bd49031e7285a3f8bc122ecbb8e833e83c7a11f895d30f3e8fd1906317aece113675166ae0d804ecf32a8bbdbaf"},
		{"fonepay", []string{"50", "check", "fonepay123", "test1", "test2"}, "f036eb09c5402a91e1926e904a423e66d041add18423959dad512b6f5fa37f1ea023197f6faae42f84b357914f5ed77723255d108b38c20c058677cfc8ac4204"},
	} {
		if got := fonepayHMAC(v.key, v.in...); got != v.want {
			t.Errorf("%v = %s", v.in, got)
		}
	}
}

type fakeSecret struct {
	t      *testing.T
	status string // the status answer's body
	last   map[string]string
	paths  []string
	used   map[string]bool
}

func (f *fakeSecret) refuse(w http.ResponseWriter, message string) {
	w.WriteHeader(http.StatusNotAcceptable)
	_, _ = w.Write([]byte(`{"documentation":"Merchant request Exception","errorCode":406,"message":"` + message + `"}`))
}

func (f *fakeSecret) handler(w http.ResponseWriter, r *http.Request) {
	f.paths = append(f.paths, r.URL.Path)
	if r.Header.Get("signature") != "" || r.Header.Get("Authorization") != "" {
		f.t.Error("Dynamic QR signs inside the body and has no login")
	}
	b := map[string]string{} // every documented field is a string
	if err := json.NewDecoder(r.Body).Decode(&b); err != nil {
		f.t.Error(err)
	}
	f.last = b
	signed := fonepayHMAC("s3cret", b["prn"], b["merchantCode"])
	if r.URL.Path == "/thirdPartyDynamicQrDownload" {
		signed = fonepayHMAC("s3cret", b["amount"], b["prn"], b["merchantCode"], b["remarks1"], b["remarks2"])
	}
	switch {
	case b["merchantCode"] != "MERCH1":
		f.refuse(w, "Invalid Merchant Code")
	case b["username"] != "merchant" || b["password"] != "pa55":
		f.refuse(w, "Invalid username")
	case b["dataValidation"] != signed:
		f.refuse(w, "Data Validation Failed")
	case r.URL.Path == "/thirdPartyDynamicQrDownload" && f.used[b["prn"]]:
		f.refuse(w, "Duplicate PRN")
	case r.URL.Path == "/thirdPartyDynamicQrDownload":
		f.used[b["prn"]] = true
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"message":"successfull","qrMessage":"000201010212QR","status":"CREATED","statusCode":201,"success":true}`))
	default:
		_, _ = w.Write([]byte(f.status))
	}
}

func newSecretFixture(t *testing.T) (*Fonepay, *fakeSecret, Credentials) {
	t.Helper()
	fake := &fakeSecret{t: t, used: map[string]bool{}}
	srv := httptest.NewServer(http.HandlerFunc(fake.handler))
	t.Cleanup(srv.Close)
	return &Fonepay{HTTP: srv.Client(), BaseURL: srv.URL, Now: time.Now}, fake, Credentials{MerchantCode: "MERCH1", Provider: "FONEPAY", Secret: "s3cret", Username: "merchant", Password: "pa55"}
}

func TestFonepayDynamicQRCreateAndVerify(t *testing.T) {
	f, fake, c := newSecretFixture(t)
	ctx := context.Background()
	in, err := f.CreateIntent(ctx, IntentRequest{Amount: 12000, Credentials: c, Reference: "ELH-0Q2K-7-3"})
	if err != nil {
		t.Fatal(err)
	}
	label := FonepayLabel("ELH-0Q2K-7-3")
	if payload, _ := in.QR.Get("payload"); payload != "000201010212QR" || in.ProviderRef == nil || *in.ProviderRef != label {
		t.Fatalf("intent = %+v", in)
	}
	if fake.last["amount"] != "12000" || fake.last["prn"] != label || len(label) > 25 || fake.last["remarks1"] != "ELH0Q2K73" {
		t.Fatalf("QR request = %v", fake.last)
	}
	// A number already used moves on to the next one; a wrong login does not.
	var taken numberTaken
	if _, err := f.CreateIntent(ctx, IntentRequest{Amount: 12000, Credentials: c, Reference: "ELH-0Q2K-7-3"}); !errors.As(err, &taken) {
		t.Fatalf("a used number: %v", err)
	}
	bad := c
	bad.Password = "wrong"
	if _, err := f.CreateIntent(ctx, IntentRequest{Amount: 12000, Credentials: bad, Reference: "ELH-0Q2K-7-4"}); err == nil || errors.As(err, &taken) {
		t.Fatalf("a wrong login: %v", err)
	}
	for name, v := range map[string]struct {
		body   string
		status string
		amount int64
		txn    string
	}{
		"paid":              {`{"fonepayTraceId":17404,"merchantCode":"MERCH1","paymentStatus":"success","prn":"` + label + `"}`, "SUCCESS", 12000, "17404"},
		"paid, amount sent": {`{"fonepayTraceId":17404,"paymentStatus":"success","totalTransactionAmount":"11000.00"}`, "SUCCESS", 11000, "17404"},
		"prn in capitals":   {`{"fonepayTraceId":17404,"paymentStatus":"success","prn":"` + strings.ToUpper(label) + `"}`, "SUCCESS", 12000, "17404"},
		"someone else's":    {`{"fonepayTraceId":17404,"paymentStatus":"success","prn":"HPother"}`, "PENDING", 12000, "17404"},
		"pending as failed": {`{"fonepayTraceId":17420,"paymentStatus":"failed","prn":"` + label + `"}`, "PENDING", 12000, "17420"},
		"nothing yet":       {`{"paymentStatus":"pending"}`, "PENDING", 12000, label},
	} {
		fake.status = v.body
		got, err := f.Verify(ctx, 12000, nil, "ELH-0Q2K-7-3", c)
		if err != nil {
			t.Fatal(name, err)
		}
		if got.Status != v.status || got.Amount != v.amount || got.ProviderTxnID != v.txn {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestFonepayDynamicQRCheckNamesWhatIsWrong(t *testing.T) {
	f, fake, good := newSecretFixture(t)
	if err := f.TestLogin(context.Background(), good); err != nil {
		t.Fatal(err)
	}
	if fake.last["amount"] != "1" || len(fake.paths) != 1 {
		t.Fatalf("check = %v %v", fake.last, fake.paths)
	}
	first := fake.last["prn"]
	if err := f.TestLogin(context.Background(), good); err != nil || fake.last["prn"] == first {
		t.Fatalf("every check needs its own number: %v", err)
	}
	for want, change := range map[string]func(*Credentials){
		"does not know this merchant code": func(c *Credentials) { c.MerchantCode = "TERM1" },
		"username or password":             func(c *Credentials) { c.Password = "wrong-one" },
		"secret key does not match":        func(c *Credentials) { c.Secret = "wrong-one" },
		"incomplete":                       func(c *Credentials) { c.Username = "" },
	} {
		c := good
		change(&c)
		err := f.TestLogin(context.Background(), c)
		if err == nil || !strings.Contains(err.Error(), want) || strings.Contains(err.Error(), "wrong-one") {
			t.Errorf("want %q, got %v", want, err)
		}
	}
}

func TestFonepaySecretProblem(t *testing.T) {
	private, _, err := GenerateFonepayKey()
	if err != nil {
		t.Fatal(err)
	}
	for raw, ok := range map[string]bool{
		"": true, "a7e3512f5032480a83137793cb2021dc": true, " a7e3512f \n": true,
		"https://secret.example/abc": false, "key: a7e3512f": false, "-----BEGIN PRIVATE KEY-----": false, private: false,
	} {
		if got := FonepaySecretProblem(raw); (got == "") != ok {
			t.Errorf("%.40q: %q", raw, got)
		}
	}
	if !fonepayDynamicQR(Credentials{Secret: "a7e3512f5032480a83137793cb2021dc"}) || fonepayDynamicQR(Credentials{Secret: private}) {
		t.Error("the key decides which product this is")
	}
}
