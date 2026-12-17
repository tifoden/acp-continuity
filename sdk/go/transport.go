package continuity

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const media = "application/a2a+json"

var dnsLabel = regexp.MustCompile("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
var utf8Parameter = regexp.MustCompile("^[ \t]*charset[ \t]*=[ \t]*(utf-8|\"utf-8\")[ \t]*$")

// Parse the single permitted parameter directly. A parameter map can collapse
// repeated charset declarations with identical values.
func validContentType(values []string, expected string) bool {
	if len(values) != 1 {
		return false
	}
	for _, c := range values[0] {
		if c > 127 {
			return false
		}
	}
	typ, param, present := strings.Cut(strings.ToLower(values[0]), ";")
	return strings.Trim(typ, " \t") == expected && (!present || utf8Parameter.MatchString(param))
}

func validOrigin(raw string, local bool) bool {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Host == "" || raw != u.Scheme+"://"+u.Host {
		return false
	}
	host := u.Hostname()
	if !(u.Scheme == "https" || local && u.Scheme == "http" && (host == "127.0.0.1" || host == "::1")) {
		return false
	}
	authority := host
	if ip, err := netip.ParseAddr(host); err == nil {
		if ip.Zone() != "" || ip.String() != host {
			return false
		}
		if ip.Is6() {
			authority = "[" + host + "]"
		}
	} else {
		if len(host) > 253 {
			return false
		}
		labels := strings.Split(host, ".")
		for _, label := range labels {
			if !dnsLabel.MatchString(label) {
				return false
			}
		}
		last := labels[len(labels)-1]
		if _, err := strconv.ParseUint(last, 10, 64); err == nil {
			return false
		}
	}
	if port := u.Port(); port != "" {
		n, e := strconv.Atoi(port)
		if e != nil || n < 1 || n > 65535 || strconv.Itoa(n) != port || n == 443 && u.Scheme == "https" || n == 80 && u.Scheme == "http" {
			return false
		}
		authority += ":" + port
	}
	return authority == u.Host
}

// Send only to the configured origin. No redirect, ambient proxy, cookie jar,
// compression, or connection reuse that could transparently replay a POST.
func (r *Router) exchange(ctx context.Context, p Peer, body []byte) Object {
	method, path, typ := http.MethodGet, "/.well-known/agent-card.json", "application/json"
	if body != nil {
		method, path, typ = http.MethodPost, "/acp/message:send", media
	}
	req, err := http.NewRequestWithContext(ctx, method, p.Origin+path, bytes.NewReader(body))
	if err != nil {
		return nil
	}
	req.Header.Set("Accept", typ)
	if body != nil {
		req.Header.Set("Content-Type", typ)
		req.Header.Set("Authorization", "Bearer "+p.Token)
		req.Header.Set("A2A-Version", "1.0")
		req.Header.Set("A2A-Extensions", Extension)
		req.GetBody = nil
	}
	res, err := r.client.Do(req)
	if err != nil {
		return nil
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || !validContentType(res.Header.Values("Content-Type"), typ) ||
		len(res.Header.Values("Content-Encoding")) > 0 || res.ContentLength > limit {
		return nil
	}
	raw, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil {
		return nil
	}
	doc, _ := decode(raw)
	return doc
}

func discover(card Object, p Peer) []string {
	matched := false
	for _, entry := range list(card, "supportedInterfaces") {
		e, _ := entry.(Object)
		if str(e, "url") == p.Origin+"/acp" && str(e, "protocolBinding") == "HTTP+JSON" && str(e, "protocolVersion") == "1.0" {
			matched = true
		}
	}
	if !matched {
		return nil
	}
	n := 0
	for _, entry := range list(obj(card, "capabilities"), "extensions") {
		e, _ := entry.(Object)
		uri := str(e, "uri")
		if uri == "" {
			return nil
		}
		if uri == Extension {
			if e["required"] != true || str(obj(e, "params"), "version") != "0.1" {
				return nil
			}
			n++
		} else if has(e, "required") && e["required"] != false {
			return nil
		}
	}
	if n != 1 {
		return nil
	}
	ids := []string{}
	seen := map[string]bool{}
	for _, entry := range list(card, "skills") {
		e, _ := entry.(Object)
		id := str(e, "id")
		if id == "" || seen[id] {
			return nil
		}
		seen[id] = true
		if validSkill(id) && (p.Skills == nil || slices.Contains(p.Skills, id)) {
			ids = append(ids, id)
		}
	}
	return ids
}
