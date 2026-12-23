package ratelimit

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	goredis "github.com/redis/go-redis/v9"

	"github.com/softmato/hostelpalika/server/internal/platform/httpx"
)

func hit(l *Limiter, ns, ua string) error {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/", nil)
	c.Request.Header.Set("User-Agent", ua)
	return l.Check(c, ns, 2, time.Minute)
}

func exercise(t *testing.T, l *Limiter, ns string) {
	for i := 0; i < 2; i++ {
		if err := hit(l, ns, "a"); err != nil {
			t.Fatalf("hit %d refused: %v", i+1, err)
		}
	}
	var e *httpx.Error
	if err := hit(l, ns, "a"); !errors.As(err, &e) || e.Status != 429 || e.ErrorCode != "RATE_LIMITED" ||
		e.Details.(map[string]int)["retryAfterSeconds"] != 60 {
		t.Fatalf("third hit: %v %+v", err, e)
	}
	if hit(l, ns, "b") != nil || hit(l, ns+"x", "a") != nil {
		t.Fatal("budgets are per client and per namespace")
	}
}

// MV-4: a hostel's Wi-Fi is one address. Signed-in people are counted one by one.
func TestSignedInCountedByAccount(t *testing.T) {
	l := New(nil, 10, time.Minute)
	who := ""
	l.User = func(*gin.Context) string { return who }
	for _, who = range []string{"asha", "bikash", ""} {
		if first, second := hit(l, "claim", "same phone"), hit(l, "claim", "same phone"); first != nil || second != nil {
			t.Fatalf("%q was stopped by somebody else's tries", who)
		}
		if hit(l, "claim", "same phone") == nil {
			t.Fatalf("%q has no limit", who)
		}
	}
}

func TestMemoryFallback(t *testing.T) {
	gin.SetMode(gin.ReleaseMode)
	now := time.Unix(1_000_000, 0)
	l := New(nil, 10, time.Minute)
	l.now = func() time.Time { return now }
	exercise(t, l, "form")
	now = now.Add(time.Minute)
	if hit(l, "form", "a") != nil {
		t.Fatal("a new window starts fresh")
	}
}

// Against the compose Redis; skipped when it is down.
func TestRedis(t *testing.T) {
	gin.SetMode(gin.ReleaseMode)
	rdb := goredis.NewClient(&goredis.Options{Addr: "127.0.0.1:6380"})
	if rdb.Ping(context.Background()).Err() != nil {
		t.Skip("local Redis not running")
	}
	defer rdb.Close()
	ns := "test-" + time.Now().Format("150405.000000")
	l := New(rdb, 10, time.Minute)
	l.now = func() time.Time { t.Fatal("memory used while Redis is up"); return time.Time{} }
	exercise(t, l, ns)
	keys, _ := rdb.Keys(context.Background(), "rl:"+ns+"*").Result()
	for _, k := range keys {
		if ttl := rdb.PTTL(context.Background(), k).Val(); ttl <= 0 || ttl > time.Minute {
			t.Errorf("%s ttl %v", k, ttl)
		}
		rdb.Del(context.Background(), k)
	}
	// a, b and x, plus the IP total of each namespace.
	if len(keys) != 5 {
		t.Errorf("keys %v", keys)
	}
}

func TestRotatingUserAgentHitsTheIPBudget(t *testing.T) {
	gin.SetMode(gin.ReleaseMode)
	l := New(nil, 10, time.Minute)
	for i := range 2 * ipBudgetFactor {
		if err := hit(l, "form", fmt.Sprintf("agent-%d", i)); err != nil {
			t.Fatalf("hit %d refused: %v", i+1, err)
		}
	}
	if hit(l, "form", "one-more-agent") == nil {
		t.Fatal("changing the user-agent must not escape the limit")
	}
}

// A Redis that accepts and never answers costs a request one short wait, then
// the memory fallback counts it (P10-12; it was ~1.3 s per hit before).
func TestHungRedisFallsBackFast(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			defer c.Close() // held open, never answered
		}
	}()
	rdb := goredis.NewClient(&goredis.Options{Addr: ln.Addr().String(), ReadTimeout: 500 * time.Millisecond, WriteTimeout: 500 * time.Millisecond, ContextTimeoutEnabled: true}) // as redis.Connect
	defer rdb.Close()
	l := New(rdb, 5, time.Minute)
	start := time.Now()
	if _, over := l.hit(context.Background(), "rl:test", 5, time.Minute); over {
		t.Fatal("first hit refused")
	}
	if took := time.Since(start); took > 400*time.Millisecond {
		t.Fatalf("took %v with Redis hung", took)
	}
}

func TestSubjectBudgetIgnoresTheClient(t *testing.T) {
	l := New(nil, 10, time.Minute)
	try := func(ip, ua, subject string) error {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("POST", "/", nil)
		c.Request.RemoteAddr = ip + ":1"
		c.Request.Header.Set("User-Agent", ua)
		return l.Subject(c, "reset", subject, 2, time.Minute)
	}
	if try("1.1.1.1", "a", "Owner@x.com") != nil || try("2.2.2.2", "b", " owner@x.com ") != nil {
		t.Fatal("first two refused")
	}
	if try("3.3.3.3", "c", "OWNER@X.COM") == nil {
		t.Fatal("a third IP reset the per-address budget")
	}
	if try("3.3.3.3", "c", "other@x.com") != nil {
		t.Fatal("budgets are per subject")
	}
}
