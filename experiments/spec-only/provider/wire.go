package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
	"unicode/utf8"
)

type object = map[string]any

const bodyLimit = 1 << 20

var malformed = errors.New("malformed JSON")

// encoding/json substitutes U+FFFD for unpaired surrogates. Check the raw
// escapes first, without interpreting a literal escaped backslash as \u.
func validUnicode(b []byte) bool {
	if !utf8.Valid(b) {
		return false
	}
	for i := 0; i < len(b); i++ {
		if b[i] != '\\' {
			continue
		}
		i++
		if i >= len(b) || b[i] != 'u' {
			continue
		}
		if i+5 > len(b) {
			return false
		}
		n, err := strconv.ParseUint(string(b[i+1:i+5]), 16, 16)
		if err != nil {
			return false
		}
		i += 4
		if n < 0xd800 || n > 0xdfff {
			continue
		}
		if n > 0xdbff || i+7 > len(b) || b[i+1] != '\\' || b[i+2] != 'u' {
			return false
		}
		low, err := strconv.ParseUint(string(b[i+3:i+7]), 16, 16)
		if err != nil || low < 0xdc00 || low > 0xdfff {
			return false
		}
		i += 6
	}
	return true
}

// The JSON decoder has checked the grammar. Compare decimal magnitudes
// exactly, without float rounding or allocating a power of ten. Convert
// only nonnegative integral terms that could be a profile Amount.
func number(n json.Number) (any, error) {
	s := string(n)
	unsigned := strings.TrimPrefix(s, "-")
	mantissa := unsigned
	var exp int64
	if i := strings.IndexAny(unsigned, "eE"); i >= 0 {
		mantissa = unsigned[:i]
		// ParseInt saturates on range error. A 1 MiB mantissa cannot
		// offset an exponent beyond the int32 range.
		exp, _ = strconv.ParseInt(unsigned[i+1:], 10, 32)
	}
	if i := strings.IndexByte(mantissa, '.'); i >= 0 {
		exp -= int64(len(mantissa) - i - 1)
		mantissa = mantissa[:i] + mantissa[i+1:]
	}
	digits := strings.TrimLeft(mantissa, "0")
	if digits == "" {
		return 0, nil
	}
	point := int64(len(digits)) + exp
	digits = strings.TrimRight(digits, "0")
	const limit = "9007199254740991"
	if point > 16 || (point == 16 && digits > limit) {
		return nil, malformed
	}
	if s[0] == '-' || point < int64(len(digits)) || point > 10 {
		return n, nil
	}
	value, err := strconv.ParseInt(digits+strings.Repeat("0", int(point)-len(digits)), 10, 32)
	if err != nil {
		return n, nil
	}
	return int(value), nil
}

func value(d *json.Decoder, depth int) (any, error) {
	if depth > 64 {
		return nil, malformed
	}
	t, err := d.Token()
	if err != nil {
		return nil, malformed
	}
	switch t {
	case json.Delim('{'):
		m := object{}
		for d.More() {
			k, err := d.Token()
			key, ok := k.(string)
			if err != nil || !ok {
				return nil, malformed
			}
			if _, has := m[key]; has {
				return nil, malformed
			}
			item, err := value(d, depth+1)
			if err != nil {
				return nil, err
			}
			m[key] = item
		}
		if close, err := d.Token(); err != nil || close != json.Delim('}') {
			return nil, malformed
		}
		return m, nil
	case json.Delim('['):
		items := []any{}
		for d.More() {
			item, err := value(d, depth+1)
			if err != nil {
				return nil, err
			}
			items = append(items, item)
		}
		if close, err := d.Token(); err != nil || close != json.Delim(']') {
			return nil, malformed
		}
		return items, nil
	default:
		if n, ok := t.(json.Number); ok {
			return number(n)
		}
		return t, nil
	}
}

func parse(b []byte) (object, bool) {
	if len(b) > bodyLimit || !validUnicode(b) {
		return nil, false
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	v, err := value(d, 0)
	obj, ok := v.(object)
	if err != nil || !ok {
		return nil, false
	}
	_, err = d.Token()
	return obj, err == io.EOF
}

func encode(v any) ([]byte, bool) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if enc.Encode(v) != nil {
		return nil, false
	}
	b := bytes.TrimSuffix(buf.Bytes(), []byte{'\n'})
	return b, len(b) <= bodyLimit
}
