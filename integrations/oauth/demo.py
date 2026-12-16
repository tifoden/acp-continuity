"""Start a browser consent flow and make one read-only ACP request."""

import argparse
from pathlib import Path

from account import LinkError, Settings, decode, link
from fixture import demo_services


def run(config, question, local=False):
    print(
        "Review the request in your browser. This session will disconnect after one question.",
        flush=True,
    )
    account = link(config, local=local)
    try:
        if local:
            # Exercise token rotation even though the first token is still fresh.
            account.refresh()
        answer = account.ask(question)
        print("Answer", ascii(answer["text"]) if not local else answer["text"])
    finally:
        account.disconnect()
        print("Disconnected.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--config",
        type=Path,
        help="Trusted external issuer settings. Default is the local demo.",
    )
    args = parser.parse_args()
    try:
        if args.config:
            config = Settings(**decode(args.config.read_bytes()))
            config.validate()
            question = input(
                "One question to share with the approved provider (no secrets): "
            ).strip()
            if not 1 <= len(question) <= 4000:
                raise LinkError("Question required (1-4000 characters).")
            run(config, question)
        else:
            with demo_services() as (issuer, _):
                run(issuer.config, "How many books do I have on loan?", local=True)
    except LinkError as error:
        raise SystemExit(str(error)) from None
    except Exception:  # noqa: BLE001 - do not expose transport errors
        raise SystemExit(
            "No verified answer. Check the configuration and grant. Do not retry automatically."
        ) from None


if __name__ == "__main__":
    main()
