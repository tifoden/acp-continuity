package main

import (
	"crypto/rand"
	"fmt"
	"io"
	"regexp"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	extension = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9"
	wireType  = "application/a2a+json"
	jsonType  = "application/json"
	lookup    = "org.example.lookup.v1"
	answer    = "acp.continuity.answer.v1"
	estimate  = 100
	ttl       = 60
)

var (
	idPattern     = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$")
	skillPattern  = regexp.MustCompile("^[a-z][a-z0-9_-]*([.][a-z][a-z0-9_-]*)+[.]v[1-9][0-9]*$")
	localePattern = regexp.MustCompile("^[a-z]{2,3}(-[A-Z]{2})?$")
	keyPattern    = regexp.MustCompile("^[A-Za-z][A-Za-z0-9_.-]{0,63}$")
)

func uuid() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("random source unavailable")
	}
	b[6] = (b[6] & 15) | 64
	b[8] = (b[8] & 63) | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func exact(m object, keys ...string) bool {
	if m == nil || len(m) != len(keys) {
		return false
	}
	for _, k := range keys {
		if _, found := m[k]; !found {
			return false
		}
	}
	return true
}

func request(root object) (string, object, bool) {
	if _, hasTask := root["task"]; hasTask {
		return "", nil, false
	}
	m, _ := root["message"].(object)
	id, _ := m["messageId"].(string)
	ex, _ := m["extensions"].([]any)
	parts, _ := m["parts"].([]any)
	if !idPattern.MatchString(id) || m["role"] != "ROLE_USER" || len(ex) != 1 || ex[0] != extension || len(parts) != 1 {
		return "", nil, false
	}
	part, _ := parts[0].(object)
	for _, key := range []string{"text", "url", "raw"} {
		if _, mixed := part[key]; mixed {
			return "", nil, false
		}
	}
	op, ok := part["data"].(object)
	return id, op, ok && part["mediaType"] == jsonType
}

func reply(id string, data object) object {
	responseID := uuid()
	for responseID == id {
		responseID = uuid()
	}
	data["inReplyTo"] = id
	return object{"message": object{
		"messageId": responseID, "role": "ROLE_AGENT", "extensions": []string{extension},
		"parts": []object{{"mediaType": jsonType, "data": data}},
	}}
}

// The skill fixes all other terms for this process. No payloads or
// credential strings enter the outstanding-offer table.
type offer struct {
	account int
	skill   string
	expiry  int64
}

type provider struct {
	origin  string
	tokens  [2][32]byte
	clock   func() time.Time
	counter io.Writer

	mu         sync.Mutex
	pending    map[string]offer
	executions uint64
}

func (p *provider) dispatch(account int, body object) (object, int) {
	id, data, ok := request(body)
	if !ok {
		return nil, 400
	}
	var result object
	var status int
	switch data["op"] {
	case "propose":
		result, status = p.propose(account, data)
	case "accept":
		result, status = p.accept(account, data)
	default:
		return nil, 400
	}
	if status != 200 {
		return nil, status
	}
	return reply(id, result), 200
}

func decline(reason string) (object, int) {
	return object{"op": "decline", "reason": reason}, 200
}

func (p *provider) propose(account int, d object) (object, int) {
	if !exact(d, "op", "skill", "locale", "effect", "maxPriceMicros", "maxRetentionSeconds", "maxEtaMs") {
		return nil, 400
	}
	skill, _ := d["skill"].(string)
	locale, _ := d["locale"].(string)
	effect, _ := d["effect"].(string)
	if len(skill) > 128 || !skillPattern.MatchString(skill) || !localePattern.MatchString(locale) || (effect != "read" && effect != "write") {
		return nil, 400
	}
	for _, field := range []string{"maxPriceMicros", "maxRetentionSeconds", "maxEtaMs"} {
		v, ok := d[field].(int)
		if !ok || v < 0 || v > 2147483647 {
			return nil, 400
		}
	}
	if skill != lookup && skill != answer {
		return decline("skill")
	}
	if locale != "en" {
		return decline("locale")
	}
	if effect != "read" {
		return decline("effect")
	}
	if d["maxEtaMs"].(int) < estimate {
		return decline("latency")
	}

	keys := []string{}
	if skill == answer {
		keys = append(keys, "regionHint")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.clock().Unix()
	for id, o := range p.pending {
		if o.expiry <= now || o.expiry > now+120 {
			delete(p.pending, id)
		}
	}
	if len(p.pending) >= 4096 {
		return decline("busy")
	}
	id := uuid()
	for p.pending[id].account != 0 {
		id = uuid()
	}
	p.pending[id] = offer{account, skill, now + ttl}
	return object{
		"op": "offer", "offerId": id, "skill": skill, "locale": locale, "effect": effect,
		"priceMicros": 0, "retentionSeconds": 0, "etaMs": estimate, "requiredContext": keys, "expiresAt": now + ttl,
	}, 200
}

func validText(v any, limit int) bool {
	s, ok := v.(string)
	return ok && s != "" && utf8.RuneCountInString(s) <= limit
}

func validate(skill string, in, ctx object) bool {
	switch skill {
	case lookup:
		_, ok := in["query"].(string)
		return ok && exact(in, "query") && exact(ctx)
	case answer:
		return exact(in, "question") && validText(in["question"], 4000) &&
			exact(ctx, "regionHint") && validText(ctx["regionHint"], 120)
	}
	return false
}

func (p *provider) claim(account int, id string, in, ctx object) (string, int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	o, ok := p.pending[id]
	if !ok || o.account != account {
		return "", 404
	}
	now := p.clock().Unix()
	if o.expiry <= now || o.expiry > now+120 {
		delete(p.pending, id)
		return "", 404
	}
	if !validate(o.skill, in, ctx) {
		return "", 400
	}
	delete(p.pending, id)
	p.executions++
	fmt.Fprintf(p.counter, "executions=%d\n", p.executions)
	return o.skill, 200
}

func (p *provider) accept(account int, d object) (object, int) {
	id, _ := d["offerId"].(string)
	in, _ := d["input"].(object)
	ctx, _ := d["context"].(object)
	if !exact(d, "op", "offerId", "input", "context") || !idPattern.MatchString(id) || in == nil || ctx == nil || len(ctx) > 32 {
		return nil, 400
	}
	for key := range ctx {
		if !keyPattern.MatchString(key) {
			return nil, 400
		}
	}
	skill, status := p.claim(account, id, in, ctx)
	if status != 200 {
		return nil, status
	}

	var output object
	switch skill {
	case lookup:
		output = object{"value": in["query"]}
	case answer:
		output = object{"text": "I have no verified local information for " + ctx["regionHint"].(string) + ".", "sources": []object{}}
	}
	return object{"op": "result", "skill": skill, "offerId": id, "priceMicros": 0, "output": output}, 200
}
