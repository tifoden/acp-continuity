package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"time"
)

func card(origin string) object {
	return object{
		"name":                 "Local read specialist",
		"description":          "Synthetic lookup and regional question service",
		"version":              "1.0.0",
		"supportedInterfaces":  []object{{"url": origin + "/acp", "protocolBinding": "HTTP+JSON", "protocolVersion": "1.0"}},
		"capabilities":         object{"extensions": []object{{"uri": extension, "required": true, "params": object{"version": "0.1"}}}},
		"securitySchemes":      object{"access": object{"httpAuthSecurityScheme": object{"scheme": "Bearer"}}},
		"securityRequirements": []object{{"schemes": object{"access": object{"list": []string{}}}}},
		"defaultInputModes":    []string{jsonType}, "defaultOutputModes": []string{jsonType},
		"skills": []object{
			{"id": lookup, "name": "Lookup", "description": "Echo a query as a value.", "tags": []string{"lookup"}},
			{"id": answer, "name": "Regional answer", "description": "Explain the limits of local coverage for a region.", "tags": []string{"answer"}},
		},
	}
}

func fail(w http.ResponseWriter, status int) {
	reason := map[int]string{
		400: "INVALID_REQUEST", 401: "UNAUTHENTICATED", 404: "NOT_FOUND", 413: "BODY_TOO_LARGE",
		415: "UNSUPPORTED_MEDIA_TYPE", 502: "EXECUTION_FAILED",
	}[status]
	payload, _ := encode(object{"error": object{
		"code": status, "message": http.StatusText(status),
		"details": []object{{"@type": "type.googleapis.com/google.rpc.ErrorInfo", "domain": "acp-continuity", "reason": reason}},
	}})
	if status == 401 {
		w.Header().Set("WWW-Authenticate", "Bearer")
	}
	w.Header().Set("Content-Type", jsonType)
	w.WriteHeader(status)
	w.Write(payload)
}

func single(h http.Header, key string) string {
	values := h.Values(key)
	if len(values) != 1 {
		return ""
	}
	return values[0]
}

func (p *provider) authenticate(h http.Header) int {
	scheme, token, ok := strings.Cut(single(h, "Authorization"), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") || token == "" {
		return 0
	}
	digest := sha256.Sum256([]byte(token))
	return subtle.ConstantTimeCompare(digest[:], p.tokens[0][:]) + 2*subtle.ConstantTimeCompare(digest[:], p.tokens[1][:])
}

func (p *provider) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodGet && r.RequestURI == "/.well-known/agent-card.json" {
		body, _ := encode(card(p.origin))
		w.Header().Set("Content-Type", jsonType)
		w.Write(body)
		return
	}
	if r.Method != http.MethodPost || r.RequestURI != "/acp/message:send" {
		fail(w, 404)
		return
	}
	h := r.Header
	account := p.authenticate(h)
	if account == 0 {
		fail(w, 401)
		return
	}
	if !strings.EqualFold(single(h, "Content-Type"), wireType) || len(h.Values("Content-Encoding")) != 0 {
		fail(w, 415)
		return
	}
	if !strings.EqualFold(single(h, "Accept"), wireType) || single(h, "A2A-Version") != "1.0" || single(h, "A2A-Extensions") != extension {
		fail(w, 400)
		return
	}
	if r.ContentLength > bodyLimit {
		fail(w, 413)
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, bodyLimit+1))
	if len(raw) > bodyLimit {
		fail(w, 413)
		return
	}
	root, ok := parse(raw)
	if err != nil || !ok {
		fail(w, 400)
		return
	}
	response, status := p.dispatch(account, root)
	if status != 200 {
		fail(w, status)
		return
	}
	body, ok := encode(response)
	if !ok {
		fail(w, 502)
		return
	}
	w.Header().Set("Content-Type", wireType)
	w.Write(body)
}

func newProvider(origin, first, second string, counter io.Writer) *provider {
	return &provider{
		origin: origin, tokens: [2][32]byte{sha256.Sum256([]byte(first)), sha256.Sum256([]byte(second))},
		clock: time.Now, pending: make(map[string]offer), counter: counter,
	}
}

func main() {
	first, second := os.Getenv("ACP_TEST_TOKEN"), os.Getenv("ACP_TEST_OTHER_TOKEN")
	if first == "" || second == "" || first == second || strings.ContainsAny(first+second, " \t\r\n") {
		fmt.Fprintln(os.Stderr, "Supply two distinct nonempty test tokens without whitespace.")
		os.Exit(1)
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		fmt.Fprintln(os.Stderr, "Loopback bind failed.")
		os.Exit(1)
	}
	origin := "http://" + listener.Addr().String()
	server := &http.Server{
		Handler:           newProvider(origin, first, second, os.Stderr),
		ErrorLog:          log.New(io.Discard, "", 0),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second,
	}
	fmt.Println(origin)
	if server.Serve(listener) != nil {
		os.Exit(1)
	}
}
