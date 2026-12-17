package continuity

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const testSkill = "org.example.lookup.v1"
const testToken = "only-for-unit-tests-1234567890"

func TestResponseContentType(t *testing.T) {
	for _, typ := range []string{"application/json", media} {
		for _, tc := range []struct {
			headers []string
			valid   bool
		}{
			{[]string{typ}, true},
			{[]string{typ + ";charset=UTF-8"}, true},
			{[]string{strings.ToUpper(typ) + " ;\tCharset = \"utf-8\""}, true},
			{[]string{typ + "; charset=iso-8859-1"}, false},
			{[]string{strings.Replace(typ, "i", "İ", 1)}, false},
			{[]string{typ + "; charset=utf-8; charset=utf-8"}, false},
			{[]string{typ + "; charset=utf-8; charset=utf-16"}, false},
			{[]string{typ + "; charset*=utf-8''utf-8"}, false},
			{[]string{typ + "; profile=other"}, false},
			{[]string{typ + ";"}, false},
			{[]string{typ, typ}, false},
		} {
			svc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				for _, value := range tc.headers {
					w.Header().Add("Content-Type", value)
				}
				fmt.Fprint(w, "{}")
			}))
			p := Peer{Origin: svc.URL, Token: testToken}
			home, err := NewRouter([]Peer{p}, Options{AllowLoopback: true})
			if err != nil {
				t.Fatal(err)
			}
			var body []byte
			if typ == media {
				body = []byte("{}")
			}
			got := home.exchange(context.Background(), p, body)
			svc.Close()
			if (got != nil) != tc.valid {
				t.Errorf("Content-Type %q, accepted = %t", tc.headers, got != nil)
			}
		}
	}
}

func TestPinnedOrigin(t *testing.T) {
	for _, raw := range []string{"https://example.com", "https://x.example:8001", "https://[2001:db8::1]"} {
		if !validOrigin(raw, false) {
			t.Fatalf("rejected %s", raw)
		}
	}
	for _, raw := range []string{"http://127.0.0.1", "http://localhost", "https://EXAMPLE.org", "https://name@example.com", "https://example.org/", "https://example.org?", "https://a.org:443", "https://bad..org", "https://a.org#frag"} {
		if validOrigin(raw, false) {
			t.Fatalf("accepted %s", raw)
		}
	}
	if !validOrigin("http://127.0.0.1:9001", true) || validOrigin("http://localhost:9001", true) {
		t.Fatal("loopback restrictions")
	}
}

func TestCredentialsAndPermissions(t *testing.T) {
	p := Peer{Origin: "https://one.example", Token: testToken, Skills: []string{}, ContextKeys: []string{"district"}}
	p2 := p
	p2.Origin = "https://two.example"
	if _, err := NewRouter([]Peer{p, p2}, Options{}); !errors.Is(err, ErrInvalid) {
		t.Fatal("reused token")
	}
	r, err := NewRouter([]Peer{p}, Options{})
	if err != nil {
		t.Fatal(err)
	}
	p.ContextKeys[0] = "private"
	if r.peers[0].ContextKeys[0] != "district" || r.peers[0].Skills == nil {
		t.Fatal("lost policy snapshot")
	}
	if strings.Contains(fmt.Sprintf("%v %#v", p, p), testToken) {
		t.Fatal("credential in formatted peer")
	}
	_, err = r.Delegate(context.Background(), Request{Skill: testSkill, Input: Object{}})
	if !errors.Is(err, ErrNoRoute) {
		t.Fatal("empty permissions")
	}
}

func TestStrictJSON(t *testing.T) {
	for _, raw := range []string{
		`{"a":{"k":0,"\u006b":1}}`, `{"a":9007199254740992}`, `{"a":"\ud800"}`, `{"x":NaN}`, `{} {}`, `null`,
		"{\"a\":" + strings.Repeat("[", 65) + strings.Repeat("]", 65) + "}",
		`{"k":"` + strings.Repeat("a", limit) + `"}`,
	} {
		if _, err := decode([]byte(raw)); err == nil {
			t.Fatal("accepted invalid JSON")
		}
	}
	v, e := decode([]byte(`{"a":"\ud83c\udf33","n":1.0,"b":true,"fraction":1.1}`))
	if e != nil || v["a"] != "🌳" || number(v, "n") != 1 || number(v, "b") != -1 || number(v, "fraction") != -1 {
		t.Fatal("numeric or Unicode handling")
	}
}

func TestAtomicClaim(t *testing.T) {
	r, _ := NewRouter([]Peer{{Origin: "https://a.example", Token: testToken}}, Options{})
	q := Offer{OfferID: uuid(), ExpiresAt: time.Now().Unix() + 60}
	var won atomic.Int32
	var wg sync.WaitGroup
	for range 32 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if r.claim("a", q) == nil {
				won.Add(1)
			}
		}()
	}
	wg.Wait()
	if won.Load() != 1 || r.claim("b", q) != nil {
		t.Fatal("expected one claim per origin")
	}
	q.ExpiresAt = time.Now().Unix()
	if r.claim("c", q) != ErrExpired {
		t.Fatal("accepted expired offer")
	}
}

func TestApprovedBytesAndReplay(t *testing.T) {
	var accepts atomic.Int32
	var origin string
	offerID := uuid()
	svc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		send := func(v Object) {
			if err := json.NewEncoder(w).Encode(v); err != nil {
				t.Error(err)
			}
		}
		if r.Method == "GET" {
			w.Header().Set("Content-Type", "application/json")
			send(Object{"supportedInterfaces": []Object{{"protocolBinding": "HTTP+JSON", "url": "http://" + r.Host + "/acp", "protocolVersion": "1.0"}},
				"capabilities": Object{"extensions": []Object{{"uri": Extension, "required": true, "params": Object{"version": "0.1"}}}},
				"skills":       []Object{{"id": testSkill}}})
			return
		}
		w.Header().Set("Content-Type", media)
		var req Object
		if json.NewDecoder(r.Body).Decode(&req) != nil {
			t.Error("message")
			return
		}
		m := obj(req, "message")
		data := obj(list(m, "parts")[0].(Object), "data")
		d := Object{"inReplyTo": m["messageId"], "skill": testSkill, "offerId": offerID, "priceMicros": 0}
		if data["op"] == "propose" {
			d["op"], d["locale"], d["effect"] = "offer", "en", "write"
			d["etaMs"], d["retentionSeconds"], d["expiresAt"], d["requiredContext"] = 1, 0, time.Now().Unix()+60, []string{"district"}
		} else {
			accepts.Add(1)
			if obj(data, "input")["x"] != "original" || obj(data, "context")["district"] != "area" {
				t.Error("approved bytes changed")
			}
			d["op"], d["output"] = "result", Object{"ok": true}
		}
		send(Object{"message": Object{"messageId": uuid(), "role": "ROLE_AGENT", "extensions": []string{Extension},
			"parts": []Object{{"mediaType": "application/json", "data": d}}}})
	}))
	defer svc.Close()
	origin = svc.URL
	r, err := NewRouter([]Peer{{Origin: origin, Token: testToken}}, Options{AllowLoopback: true})
	if err != nil {
		t.Fatal(err)
	}
	policy := DefaultPolicy()
	policy.AllowedContext = []string{"district"}
	policy.Effect = "write"
	task := Request{Skill: testSkill, Input: Object{"x": "original"}, Memory: Object{"district": "area"}, Policy: &policy,
		Approve: func(v Review) bool {
			v.Input["x"] = "mutated"
			v.Context["district"] = "changed"
			v.Offer.RequiredContext[0] = "other"
			return true
		}}
	first, err := r.Delegate(context.Background(), task)
	if err != nil || first.Offer.RequiredContext[0] != "district" || first.Output["ok"] != true {
		t.Fatal("initial write failed", err)
	}
	if _, err = r.Delegate(context.Background(), task); err != ErrReplay || accepts.Load() != 1 {
		t.Fatal("offer was replayed", err)
	}
}
