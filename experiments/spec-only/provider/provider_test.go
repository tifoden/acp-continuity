package main

import (
	"bytes"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func send(p *provider, token string, data object) (object, int) {
	body, _ := encode(object{"message": object{
		"messageId": uuid(), "role": "ROLE_USER", "extensions": []string{extension},
		"parts": []object{{"mediaType": jsonType, "data": data}},
	}})
	req := httptest.NewRequest("POST", "/acp/message:send", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("A2A-Version", "1.0")
	req.Header.Set("A2A-Extensions", extension)
	req.Header.Set("Content-Type", wireType)
	req.Header.Set("Accept", wireType)
	rec := httptest.NewRecorder()
	p.ServeHTTP(rec, req)
	if rec.Code != 200 {
		return nil, rec.Code
	}
	reply, _ := parse(rec.Body.Bytes())
	return reply["message"].(object)["parts"].([]any)[0].(object)["data"].(object), 200
}

func proposal(skill string, eta int) object {
	return object{"op": "propose", "skill": skill, "locale": "en", "effect": "read", "maxPriceMicros": 0, "maxRetentionSeconds": 0, "maxEtaMs": eta}
}

func TestRead(t *testing.T) {
	var log bytes.Buffer
	p := newProvider("http://127.0.0.1:3456", "one", "two", &log)
	card := httptest.NewRecorder()
	p.ServeHTTP(card, httptest.NewRequest("GET", "/.well-known/agent-card.json", nil))
	if card.Code != 200 || !strings.Contains(card.Body.String(), p.origin+"/acp") {
		t.Fatal("discovery")
	}
	if _, status := send(p, "invalid", proposal(lookup, 100)); status != 401 {
		t.Fatal("credentials")
	}
	if d, _ := send(p, "two", proposal(lookup, 0)); d["reason"] != "latency" {
		t.Fatal("estimate")
	}
	if d, _ := send(p, "two", proposal("org.example.unavailable.v1", 100)); d["reason"] != "skill" {
		t.Fatal("unavailable")
	}
	quote, _ := send(p, "two", proposal(lookup, 100))
	query := "München 🌉"
	accept := object{"op": "accept", "offerId": quote["offerId"], "input": object{"query": query}, "context": object{}}
	if _, status := send(p, "one", accept); status != 404 {
		t.Fatal("account binding")
	}
	result, status := send(p, "two", accept)
	if status != 200 || result["output"].(object)["value"] != query {
		t.Fatal("lookup")
	}
	quote, _ = send(p, "one", proposal(answer, 100))
	accept = object{"op": "accept", "offerId": quote["offerId"], "input": object{"question": "Where?"}, "context": object{}}
	if _, status := send(p, "one", accept); status != 400 {
		t.Fatal("missing context")
	}
	accept["context"] = object{"regionHint": "Riverside"}
	replies := make(chan int, 16)
	for i := 0; i < 16; i++ {
		go func() {
			result, status := send(p, "one", accept)
			if status == 200 && !strings.Contains(result["output"].(object)["text"].(string), "Riverside") {
				status = 500
			}
			replies <- status
		}()
	}
	count := 0
	for i := 0; i < 16; i++ {
		switch <-replies {
		case 200:
			count++
		case 404:
		default:
			t.Fatal("unexpected status")
		}
	}
	if count != 1 || log.String() != "executions=1\nexecutions=2\n" {
		t.Fatal("execution count")
	}
	quote, _ = send(p, "one", proposal(answer, 100))
	p.clock = func() time.Time { return time.Unix(int64(quote["expiresAt"].(int)), 0) }
	accept["offerId"] = quote["offerId"]
	if _, status := send(p, "one", accept); status != 404 {
		t.Fatal("exclusive expiration")
	}
}

func TestStrictWire(t *testing.T) {
	for _, bad := range []string{
		"{\"a\":1,\"\\u0061\":2}", "{\"a\":\"\\ud8ff\"}", "{\"a\":91e14}",
		"{\"a\":9007199254740991.0001}", "{\"a\":1e1000}", "{}{}",
		"{\"a\":" + strings.Repeat("[", 64) + "0" + strings.Repeat("]", 64) + "}",
	} {
		if _, ok := parse([]byte(bad)); ok {
			t.Fatalf("accepted %q", bad)
		}
	}
	input := []byte("{\"a\":0.0,\"b\":1.23e2,\"c\":\"\\ud83c\\udf09\",\"d\":1.00000000000000000001}")
	obj, ok := parse(input)
	if !ok || obj["a"] != 0 || obj["b"] != 123 || obj["c"] != "🌉" || obj["d"] == 1 {
		t.Fatal("numeric or Unicode precision")
	}
}
