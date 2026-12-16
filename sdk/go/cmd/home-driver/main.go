// Command home-driver is for the synthetic home conformance tests only.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"

	acp "github.com/tifoden/acp-continuity/sdk/go"
)

func main() {
	var task struct {
		Version, Approval, Skill string
		Input, Memory            acp.Object
		Policy                   acp.Policy
		Peers                    []struct {
			Origin, Token       string
			Skills, ContextKeys []string
		}
	}
	if json.NewDecoder(os.Stdin).Decode(&task) != nil || (task.Version != "" && task.Version != "0.1") {
		os.Exit(2)
	}
	var peers []acp.Peer
	for _, p := range task.Peers {
		peers = append(peers, acp.Peer{Origin: p.Origin, Token: p.Token, Skills: p.Skills, ContextKeys: p.ContextKeys})
	}
	home, err := acp.NewRouter(peers, acp.Options{AllowLoopback: true})
	if err != nil {
		os.Exit(2)
	}
	req := acp.Request{Skill: task.Skill, Input: task.Input, Memory: task.Memory, Policy: &task.Policy}
	views := []acp.Review{}
	if task.Approval != "omit" {
		req.Approve = func(view acp.Review) bool { views = append(views, view); return task.Approval == "allow" }
	}
	result, err := home.Delegate(context.Background(), req)
	out := acp.Object{"reviews": views}
	var uncertain *acp.UncertainError
	switch {
	case err == nil:
		out["status"], out["provider"], out["offerId"], out["messageId"], out["output"] = "ok", result.Provider, result.Offer.OfferID, result.MessageID, result.Output
	case errors.Is(err, acp.ErrNoRoute):
		out["status"] = "no-route"
	case errors.Is(err, acp.ErrApprovalRequired):
		out["status"] = "approval-required"
	case errors.As(err, &uncertain):
		out["status"], out["provider"], out["offerId"], out["messageId"] = "uncertain", uncertain.Provider, uncertain.OfferID, uncertain.MessageID
	default:
		os.Exit(2)
	}
	if json.NewEncoder(os.Stdout).Encode(out) != nil {
		os.Exit(2)
	}
}
