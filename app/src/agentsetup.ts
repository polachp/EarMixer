// What each agent needs to reach EarShotMixer: a local HTTP MCP server with a token in a header.
// The names, their order and the hints are those of HeadShift. Only formats from the maker's own documentation, read on 31 December 2026:
//   Claude Code         https://code.claude.com/docs/en/mcp
//   ChatGPT and Codex   https://learn.chatgpt.com/docs/extend/mcp?surface=cli (one config.toml; `codex mcp add` has no documented option for a fixed header)
//   Antigravity         https://antigravity.google/docs/mcp/?tab=cli
//   Cursor              https://cursor.com/docs/mcp
//   VS Code (Copilot)   https://code.visualstudio.com/docs/agents/reference/mcp-configuration
// Left out: Claude Desktop, whose connectors come from Anthropic's cloud and not from this PC
// (https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

export interface AgentSetup {
  id: string;
  name: string;
  /** Where it goes, for the explanation. */
  where(url: string): string;
  /** The same in a few words, shown after the copying. */
  put: string;
  /** A command for a terminal; otherwise an entry for a settings file. */
  command?: true;
  text(url: string, token: string): string;
}

const TERMINAL = "Paste it into a terminal";
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const json = (server: object) => JSON.stringify({ mcpServers: { earshotmixer: server } }, null, 2) + "\n";
/** A JSON string is a TOML string too. */
const toml = (url: string, token: string) => `[mcp_servers.earshotmixer]\nurl = ${JSON.stringify(url)}\nhttp_headers = { "Authorization" = ${JSON.stringify(bearer(token).Authorization)} }\n`;

export const AGENTS: AgentSetup[] = [
  { id: "claude-code", name: "Claude Code", where: () => "Run it in a terminal, then start a new session.", put: TERMINAL, command: true,
    text: (url, token) => `claude mcp add --scope user --transport http earshotmixer ${url} --header "Authorization: Bearer ${token}"` },
  { id: "chatgpt", name: "ChatGPT desktop app", where: () => "Add it to %USERPROFILE%\\.codex\\config.toml, then restart ChatGPT.", put: "Into %USERPROFILE%\\.codex\\config.toml", text: toml },
  { id: "codex", name: "OpenAI Codex", where: () => "Add it to %USERPROFILE%\\.codex\\config.toml, then start a new session.", put: "Into %USERPROFILE%\\.codex\\config.toml", text: toml },
  { id: "antigravity", name: "Google Antigravity", where: () => "Run it in a terminal, with the Antigravity CLI installed.", put: TERMINAL, command: true,
    text: (url, token) => `agy mcp add --type http -H "Authorization: Bearer ${token}" earshotmixer ${url}` },
  { id: "cursor", name: "Cursor", where: () => "Add it to %USERPROFILE%\\.cursor\\mcp.json, then restart Cursor.", put: "Into %USERPROFILE%\\.cursor\\mcp.json",
    text: (url, token) => json({ url, headers: bearer(token) }) },
  { id: "vscode", name: "VS Code (Copilot)", where: () => "Add it to %USERPROFILE%\\.copilot\\mcp-config.json.", put: "Into %USERPROFILE%\\.copilot\\mcp-config.json",
    text: (url, token) => json({ type: "http", url, headers: bearer(token), tools: ["*"] }) },
  { id: "other", name: "Other MCP client", where: (url) => `Local MCP server over HTTP (Streamable HTTP): ${url}, with the token in the Authorization header. The copied entry has both.`, put: "Into the MCP settings of your client",
    text: (url, token) => json({ type: "http", url, headers: bearer(token) }) },
];

/** The chosen agent; the first one when this version doesn't know the saved choice. */
export const agentSetup = (id: string): AgentSetup => AGENTS.find((a) => a.id === id) ?? AGENTS[0];
