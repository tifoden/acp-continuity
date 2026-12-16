package continuity

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"regexp"
	"strconv"
	"unicode/utf8"
)

// Extension is the immutable identifier of the ACP Continuity 0.1 draft.
const Extension = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9"
const limit = 1 << 20
const maxSafe = 1<<53 - 1

var (
	skillRE  = regexp.MustCompile("^[a-z][a-z0-9_-]*([.][a-z][a-z0-9_-]*)+[.]v[1-9][0-9]*$")
	localeRE = regexp.MustCompile("^[a-z]{2,3}(-[A-Z]{2})?$")
	keyRE    = regexp.MustCompile("^[A-Za-z][A-Za-z0-9_.-]{0,63}$")
	uuidRE   = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
	tokenRE  = regexp.MustCompile("^[A-Za-z0-9._~+/-]+={0,2}$")
)

func uuid() string {
	var u [16]byte
	if _, err := rand.Read(u[:]); err != nil {
		panic("secure randomness unavailable")
	}
	u[6] = u[6]&15 | 64
	u[8] = u[8]&63 | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", u[:4], u[4:6], u[6:8], u[8:10], u[10:])
}

func validSkill(id string) bool { return len(id) <= 128 && skillRE.MatchString(id) }
func validKeys(keys []string) bool {
	if len(keys) > 32 {
		return false
	}
	seen := map[string]bool{}
	for _, k := range keys {
		if !keyRE.MatchString(k) || seen[k] {
			return false
		}
		seen[k] = true
	}
	return true
}

// encoding/json replaces lone UTF-16 surrogate escapes. Reject them before decoding.
func validUnicode(raw []byte) bool {
	if !utf8.Valid(raw) {
		return false
	}
	for i := 0; i < len(raw); i++ {
		if raw[i] != '\\' {
			continue
		}
		i++
		if i >= len(raw) || raw[i] != 'u' {
			continue
		}
		if i+5 > len(raw) {
			return false
		}
		n, e := strconv.ParseUint(string(raw[i+1:i+5]), 16, 16)
		if e != nil {
			return false
		}
		i += 4
		if n < 0xd800 || n > 0xdfff {
			continue
		}
		if n >= 0xdc00 || i+7 > len(raw) || string(raw[i+1:i+3]) != "\\u" {
			return false
		}
		m, e := strconv.ParseUint(string(raw[i+3:i+7]), 16, 16)
		if e != nil || m < 0xdc00 || m > 0xdfff {
			return false
		}
		i += 6
	}
	return true
}

// Token-level parsing preserves exact keys and rejects duplicates even in metadata.
func value(dec *json.Decoder, depth int) (any, error) {
	if depth > 64 {
		return nil, ErrInvalid
	}
	t, err := dec.Token()
	if err != nil {
		return nil, ErrInvalid
	}
	switch t {
	case json.Delim('{'):
		obj := Object{}
		for dec.More() {
			key, err := dec.Token()
			k, ok := key.(string)
			if err != nil || !ok {
				return nil, ErrInvalid
			}
			if _, exists := obj[k]; exists {
				return nil, ErrInvalid
			}
			v, err := value(dec, depth+1)
			if err != nil {
				return nil, err
			}
			obj[k] = v
		}
		if end, err := dec.Token(); err != nil || end != json.Delim('}') {
			return nil, ErrInvalid
		}
		return obj, nil
	case json.Delim('['):
		items := []any{}
		for dec.More() {
			v, err := value(dec, depth+1)
			if err != nil {
				return nil, err
			}
			items = append(items, v)
		}
		if end, err := dec.Token(); err != nil || end != json.Delim(']') {
			return nil, ErrInvalid
		}
		return items, nil
	}
	if n, ok := t.(float64); ok && (math.IsInf(n, 0) || math.IsNaN(n) || math.Abs(n) > maxSafe) {
		return nil, ErrInvalid
	}
	return t, nil
}

func decode(b []byte) (Object, error) {
	if len(b) > limit || !validUnicode(b) {
		return nil, ErrInvalid
	}
	d := json.NewDecoder(bytes.NewReader(b))
	v, err := value(d, 0)
	m, ok := v.(Object)
	if _, end := d.Token(); err != nil || !ok || end != io.EOF {
		return nil, ErrInvalid
	}
	return m, nil
}

func snapshot(m Object) (Object, error) {
	raw, err := json.Marshal(m)
	if err != nil {
		return nil, ErrInvalid
	}
	return decode(raw)
}

func envelope(data Object) (string, []byte, error) {
	id := uuid()
	body, err := json.Marshal(Object{"message": Object{"messageId": id, "role": "ROLE_USER",
		"extensions": []string{Extension}, "parts": []Object{{"mediaType": "application/json", "data": data}}}})
	if err != nil {
		return "", nil, ErrInvalid
	}
	if _, err = decode(body); err != nil {
		return "", nil, err
	}
	return id, body, nil
}
func str(m Object, key string) string { s, _ := m[key].(string); return s }
func obj(m Object, key string) Object { o, _ := m[key].(Object); return o }
func list(m Object, key string) []any { a, _ := m[key].([]any); return a }
func has(m Object, key string) bool   { _, ok := m[key]; return ok }

func reply(doc Object, mid string) Object {
	m := obj(doc, "message")
	rid := str(m, "messageId")
	ext, parts := list(m, "extensions"), list(m, "parts")
	if has(doc, "task") || !uuidRE.MatchString(rid) || rid == mid || str(m, "role") != "ROLE_AGENT" ||
		len(ext) != 1 || ext[0] != Extension || len(parts) != 1 {
		return nil
	}
	p, _ := parts[0].(Object)
	if str(p, "mediaType") != "application/json" || has(p, "raw") || has(p, "text") || has(p, "url") {
		return nil
	}
	data := obj(p, "data")
	if str(data, "inReplyTo") != mid {
		return nil
	}
	return data
}

func number(m Object, k string) int64 {
	n, ok := m[k].(float64)
	if !ok || n < 0 || math.Trunc(n) != n {
		return -1
	}
	return int64(n)
}

func parseOffer(data Object, id string, p Policy) (Offer, bool) {
	q := Offer{Op: str(data, "op"), InReplyTo: str(data, "inReplyTo"), OfferID: str(data, "offerId"),
		Skill: str(data, "skill"), Locale: str(data, "locale"), Effect: str(data, "effect"),
		PriceMicros: number(data, "priceMicros"), RetentionSeconds: number(data, "retentionSeconds"),
		EtaMs: number(data, "etaMs"), ExpiresAt: number(data, "expiresAt"), RequiredContext: []string{}}
	keys := list(data, "requiredContext")
	if len(data) != 11 || q.Op != "offer" || !uuidRE.MatchString(q.OfferID) || q.Skill != id ||
		q.Locale != p.Locale || q.Effect != p.Effect || !q.within(p) || keys == nil || len(keys) > 32 {
		return Offer{}, false
	}
	for _, v := range keys {
		s, _ := v.(string)
		q.RequiredContext = append(q.RequiredContext, s)
	}
	return q, validKeys(q.RequiredContext)
}

func parseResult(data Object, q Offer) Object {
	if len(data) != 6 || str(data, "op") != "result" || str(data, "offerId") != q.OfferID ||
		str(data, "skill") != q.Skill || number(data, "priceMicros") != q.PriceMicros {
		return nil
	}
	return obj(data, "output")
}
