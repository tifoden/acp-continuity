// Package continuity implements the ACP Continuity 0.1 home role over A2A HTTP+JSON.
package continuity

import (
	"context"
	"errors"
	"math"
	"net/http"
	"slices"
	"sync"
	"time"
)

// Object represents a JSON object. Received numbers use float64.
type Object = map[string]any

// Peer configures one pre-authorized origin. Nil restrictions allow all,
// while empty non-nil slices grant nothing. Credentials stay off the wire on GET.
type Peer struct {
	Origin              string
	Token               string `json:"-"`
	Skills, ContextKeys []string
}

func (p Peer) String() string   { return "Peer(" + p.Origin + ")" }
func (p Peer) GoString() string { return p.String() }

// Options sets a timeout for each HTTP exchange. HTTP loopback is test-only.
type Options struct {
	AllowLoopback bool
	Timeout       time.Duration
}

// Policy fixes hard limits. Use DefaultPolicy for standard read-only settings.
type Policy struct {
	Locale              string   `json:"locale"`
	Effect              string   `json:"effect"`
	MaxPriceMicros      int64    `json:"maxPriceMicros"`
	MaxRetentionSeconds int64    `json:"maxRetentionSeconds"`
	MaxEtaMs            int64    `json:"maxEtaMs"`
	AllowedContext      []string `json:"allowedContext"`
}

func DefaultPolicy() Policy { return Policy{Locale: "en", Effect: "read", MaxEtaMs: 30000} }

func (p Policy) valid() bool {
	if !localeRE.MatchString(p.Locale) || (p.Effect != "read" && p.Effect != "write") || !validKeys(p.AllowedContext) {
		return false
	}
	for _, n := range []int64{p.MaxPriceMicros, p.MaxRetentionSeconds, p.MaxEtaMs} {
		if n < 0 || n > math.MaxInt32 {
			return false
		}
	}
	return true
}

// Offer is a provider's one-use quote.
type Offer struct {
	Op               string   `json:"op"`
	InReplyTo        string   `json:"inReplyTo"`
	OfferID          string   `json:"offerId"`
	Skill            string   `json:"skill"`
	Locale           string   `json:"locale"`
	Effect           string   `json:"effect"`
	PriceMicros      int64    `json:"priceMicros"`
	RetentionSeconds int64    `json:"retentionSeconds"`
	EtaMs            int64    `json:"etaMs"`
	RequiredContext  []string `json:"requiredContext"`
	ExpiresAt        int64    `json:"expiresAt"`
}

func (q Offer) within(p Policy) bool {
	return q.PriceMicros >= 0 && q.PriceMicros <= p.MaxPriceMicros && q.RetentionSeconds >= 0 && q.RetentionSeconds <= p.MaxRetentionSeconds && q.EtaMs >= 0 && q.EtaMs <= p.MaxEtaMs && q.fresh()
}

func (q Offer) fresh() bool {
	now := time.Now().Unix()
	return now < q.ExpiresAt && q.ExpiresAt <= now+120
}

func (q Offer) better(b Offer) bool {
	left := [...]int64{int64(len(q.RequiredContext)), q.PriceMicros, q.RetentionSeconds, q.EtaMs}
	right := [...]int64{int64(len(b.RequiredContext)), b.PriceMicros, b.RetentionSeconds, b.EtaMs}
	return slices.Compare(left[:], right[:]) < 0
}

// Request sends Input in full to the winner. Memory is filtered separately.
// A nil Policy uses DefaultPolicy. Approve must be provided for every write.
type Request struct {
	Skill         string
	Input, Memory Object
	Policy        *Policy
	Approve       func(Review) bool
}

// Review is a detached snapshot for one local authorization decision.
type Review struct {
	Provider string `json:"provider"`
	Offer    Offer  `json:"offer"`
	Input    Object `json:"input"`
	Context  Object `json:"context"`
}

type Decision struct{ Provider, Reason string }

type Result struct {
	Provider, MessageID string
	Offer               Offer
	Output              Object
	Decisions           []Decision
}

var (
	ErrInvalid          = errors.New("invalid ACP configuration or request")
	ErrNoRoute          = errors.New("no eligible offer")
	ErrApprovalRequired = errors.New("approval missing or denied")
	ErrExpired          = errors.New("offer expired")
	ErrReplay           = errors.New("offer already attempted")
	ErrCapacity         = errors.New("offer replay cache full")
)

// UncertainError indicates that execution may already have happened.
// Reconcile these identifiers with the provider before any further attempt.
type UncertainError struct{ Provider, OfferID, MessageID string }

func (*UncertainError) Error() string { return "unconfirmed delegation, do not retry automatically" }

// Router is safe for concurrent calls. Reuse one per home account.
type Router struct {
	peers  []Peer
	client *http.Client
	mu     sync.Mutex
	spent  map[[2]string]time.Time
}

func NewRouter(peers []Peer, opts Options) (*Router, error) {
	if opts.Timeout == 0 {
		opts.Timeout = 30 * time.Second
	}
	if len(peers) < 1 || len(peers) > 64 || opts.Timeout < time.Millisecond || opts.Timeout > 120*time.Second {
		return nil, ErrInvalid
	}
	uniqueOrigins, uniqueTokens := map[string]bool{}, map[string]bool{}
	r := &Router{spent: make(map[[2]string]time.Time), client: &http.Client{
		Timeout:       opts.Timeout,
		Transport:     &http.Transport{DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 65536},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	for _, p := range peers {
		if !validOrigin(p.Origin, opts.AllowLoopback) || len(p.Token) < 16 || len(p.Token) > 4096 || !tokenRE.MatchString(p.Token) ||
			uniqueOrigins[p.Origin] || uniqueTokens[p.Token] || !validKeys(p.ContextKeys) {
			return nil, ErrInvalid
		}
		for _, id := range p.Skills {
			if !validSkill(id) {
				return nil, ErrInvalid
			}
		}
		uniqueOrigins[p.Origin], uniqueTokens[p.Token] = true, true
		p.Skills, p.ContextKeys = slices.Clone(p.Skills), slices.Clone(p.ContextKeys)
		r.peers = append(r.peers, p)
	}
	return r, nil
}

func (r *Router) parallel(f func(int, Peer)) {
	var wg sync.WaitGroup
	for i, p := range r.peers {
		wg.Add(1)
		go func() { defer wg.Done(); f(i, p) }()
	}
	wg.Wait()
}

type Discovery struct {
	Provider string
	Skills   []string
}

// Discover reads public cards without authentication in configured order.
func (r *Router) Discover(ctx context.Context) []Discovery {
	out := make([]Discovery, len(r.peers))
	r.parallel(func(i int, p Peer) { out[i] = Discovery{p.Origin, discover(r.exchange(ctx, p, nil), p)} })
	return out
}

func (r *Router) quote(ctx context.Context, p Peer, id string, policy Policy, memory Object) (Offer, string) {
	if p.Skills != nil && !slices.Contains(p.Skills, id) {
		return Offer{}, "peer-policy"
	}
	if !slices.Contains(discover(r.exchange(ctx, p, nil), p), id) {
		return Offer{}, "unavailable"
	}
	mid, body, err := envelope(Object{"op": "propose", "skill": id, "locale": policy.Locale, "effect": policy.Effect,
		"maxPriceMicros": policy.MaxPriceMicros, "maxRetentionSeconds": policy.MaxRetentionSeconds, "maxEtaMs": policy.MaxEtaMs})
	if err != nil {
		return Offer{}, "invalid"
	}
	data := reply(r.exchange(ctx, p, body), mid)
	if len(data) == 3 && str(data, "op") == "decline" {
		switch reason := str(data, "reason"); reason {
		case "skill", "locale", "effect", "price", "retention", "latency", "busy":
			return Offer{}, "declined-" + reason
		}
	}
	offer, ok := parseOffer(data, id, policy)
	if !ok {
		return Offer{}, "invalid-or-unreachable"
	}
	for _, k := range offer.RequiredContext {
		if !has(memory, k) || p.ContextKeys != nil && !slices.Contains(p.ContextKeys, k) {
			return Offer{}, "context-denied"
		}
	}
	return offer, "eligible"
}

func (r *Router) claim(origin string, q Offer) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := time.Now()
	if !q.fresh() {
		return ErrExpired
	}
	if len(r.spent) >= 4096 {
		for key, expiry := range r.spent {
			if !expiry.After(now) {
				delete(r.spent, key)
			}
		}
	}
	key := [2]string{origin, q.OfferID}
	if r.spent[key].After(now) {
		return ErrReplay
	}
	if len(r.spent) >= 4096 {
		return ErrCapacity
	}
	r.spent[key] = now.Add(120 * time.Second)
	return nil
}

// Delegate compares eligible offers in parallel, then attempts one acceptance.
// Validate Result.Output against the application's domain contract before use.
func (r *Router) Delegate(ctx context.Context, task Request) (Result, error) {
	policy := DefaultPolicy()
	if task.Policy != nil {
		policy = *task.Policy
	}
	if !validSkill(task.Skill) || !policy.valid() {
		return Result{}, ErrInvalid
	}
	if policy.Effect == "write" && task.Approve == nil {
		return Result{}, ErrApprovalRequired
	}
	input, err := snapshot(task.Input)
	if err != nil {
		return Result{}, err
	}
	fields := Object{}
	for _, k := range policy.AllowedContext {
		if v, ok := task.Memory[k]; ok {
			fields[k] = v
		}
	}
	memory, err := snapshot(fields)
	if err != nil {
		return Result{}, err
	}
	offers := make([]Offer, len(r.peers))
	decisions := make([]Decision, len(r.peers))
	r.parallel(func(i int, p Peer) {
		q, reason := r.quote(ctx, p, task.Skill, policy, memory)
		offers[i], decisions[i] = q, Decision{p.Origin, reason}
	})
	if err := ctx.Err(); err != nil {
		return Result{}, err
	}
	best := -1
	for i, q := range offers {
		if decisions[i].Reason != "eligible" {
			continue
		}
		if !q.fresh() {
			decisions[i].Reason = "expired"
			continue
		}
		if best < 0 || q.better(offers[best]) {
			best = i
		}
	}
	if best < 0 {
		return Result{Decisions: decisions}, ErrNoRoute
	}
	peer, q := r.peers[best], offers[best]
	decisions[best].Reason = "selected"
	shared := Object{}
	for _, k := range q.RequiredContext {
		shared[k] = memory[k]
	}
	mid, body, err := envelope(Object{"op": "accept", "offerId": q.OfferID, "input": input, "context": shared})
	if err != nil {
		return Result{}, err
	}
	// Freeze the exact bytes before presenting the local UI with its own view.
	if task.Approve != nil {
		view := q
		view.RequiredContext = slices.Clone(q.RequiredContext)
		if !task.Approve(Review{peer.Origin, view, input, shared}) {
			return Result{}, ErrApprovalRequired
		}
	}
	if err := ctx.Err(); err != nil {
		return Result{}, err
	}
	if err := r.claim(peer.Origin, q); err != nil {
		return Result{}, err
	}
	output := parseResult(reply(r.exchange(ctx, peer, body), mid), q)
	if output == nil {
		return Result{}, &UncertainError{peer.Origin, q.OfferID, mid}
	}
	return Result{peer.Origin, mid, q, output, decisions}, nil
}
