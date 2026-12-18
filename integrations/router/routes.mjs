// Only the owner supplies these grants. A prompt or a connector response
// cannot add an origin, choose an arbitrary tool or grant a new effect.
export const grants = [
  {
    provider: "deepwiki",
    oauthPublic: true,
    aliases: ["딥위키"],
    capability: "repository.topics",
    description:
      "List documentation topics for a public GitHub repository (owner/name) via DeepWiki.",
    effect: "read",
    enabled: true,
    pattern: "repository",
    transport: "mcp",
    url: "https://mcp.deepwiki.com/mcp",
    tool: "read_wiki_structure",
    argument: "repoName",
  },
  {
    provider: "muse",
    aliases: ["뮤즈"],
    capability: "threads.search",
    description:
      "Find a recent public Threads post by @handle using Muse social search. " +
      "For pending jobs call acp_result until terminal, without asking the user to move messages.",
    effect: "read",
    enabled: true,
    pattern: "handle",
    transport: "inbox",
    receiver: "MUSE_HASH",
    watch: "MUSE_WATCH",
    validate: "threads",
  },
];
