// Example basic calls the read-only conformance fixture. Use only a test account.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"

	acp "github.com/tifoden/acp-continuity/sdk/go"
)

func main() {
	const id = "org.example.lookup.v1"
	peer := acp.Peer{Origin: os.Getenv("ACP_ORIGIN"), Token: os.Getenv("ACP_TOKEN"), Skills: []string{id}, ContextKeys: []string{}}
	router, err := acp.NewRouter([]acp.Peer{peer}, acp.Options{AllowLoopback: os.Getenv("ACP_TEST_LOOPBACK") == "1"})
	if err != nil {
		log.Fatal(err)
	}
	receipt, err := router.Delegate(context.Background(), acp.Request{Skill: id, Input: acp.Object{"query": "Cedar Park"}})
	var unknown *acp.UncertainError
	if errors.As(err, &unknown) {
		log.Fatalf("reconcile with %s using offer %s and message %s", unknown.Provider, unknown.OfferID, unknown.MessageID)
	}
	if err != nil {
		log.Fatal(err)
	}
	if len(receipt.Output) != 1 || receipt.Output["value"] != "Cedar Park" {
		log.Fatal("unexpected result")
	}
	fmt.Println(receipt.Output["value"])
}
