// Storefront navigation labels inferred from public product titles. These are
// not supplier-provided categories and never confer resale authorization.
const groups = [
  ["adobe", "Adobe", "🎨", /\badobe\b/i],
  ["amazon-prime", "Amazon Prime", "📺", /\b(?:amazon\s+prime|prime\s+video)\b/i],
  ["apple", "Apple", "🎵", /\bapple\s+(?:music|tv)\b/i],
  ["autodesk", "Autodesk", "📐", /\bautodesk\b/i],
  ["bolt", "Bolt", "⚡", /\bbolt(?:\.new)?\b/i],
  ["canva", "Canva", "🎨", /\bcanva\b/i],
  ["capcut", "CapCut", "🎬", /\bcapcut\b/i],
  ["chatgpt", "ChatGPT", "🤖", /\b(?:chat\s*gpt|codex)\b/i],
  ["claude", "Claude", "✳️", /\bclaude\b/i],
  ["coursera", "Coursera", "🎓", /\bcoursera\b/i],
  ["edx", "edX", "🎓", /\bedx\b/i],
  ["elevenlabs", "ElevenLabs", "🎙", /\beleven\s*labs?\b/i],
  ["esim", "eSIM", "📶", /\besim\b/i],
  ["figma", "Figma", "🎨", /\bfigma\b/i],
  ["framer", "Framer", "🖼", /\bframer\b/i],
  ["gamma", "Gamma", "📊", /\bgamma\b/i],
  ["google", "Google / Gemini", "✨", /\b(?:google|gemini)\b/i],
  ["granola", "Granola", "📝", /\bgranola\b/i],
  ["grok", "Grok", "✦", /\bgrok\b/i],
  ["hotmail", "Hotmail / Outlook", "📧", /\b(?:hotmail|outlook)\b/i],
  ["ilovepdf", "iLovePDF", "📄", /\bilovepdf\b/i],
  ["intercom", "Intercom", "💬", /\bintercom\b/i],
  ["jetbrains", "JetBrains", "💻", /\bjetbrains\b/i],
  ["joinsecret", "JoinSecret", "🔑", /\bjoinsecret\b/i],
  ["kimi", "Kimi / DeepSeek", "🤖", /\b(?:kimi|deepseek)\b/i],
  ["manus", "Manus", "✋", /\bmanus\b/i],
  ["microsoft", "Microsoft Office", "📂", /\b(?:microsoft|office\s*365)\b/i],
  ["mobbin", "Mobbin", "📱", /\bmobbin\b/i],
  ["notion", "Notion", "📓", /\bnotion\b/i],
  ["osn", "OSN", "📺", /\bosn\b/i],
  ["pangram", "Pangram", "✍️", /\bpangram\b/i],
  ["railway", "Railway", "🚆", /\brailway\b/i],
  ["render", "Render", "☁️", /\brender\b/i],
  ["replit", "Replit", "💻", /\breplit\b/i],
  ["scribd", "Scribd", "📚", /\bscribd\b/i],
  ["shahid", "Shahid", "📺", /\bshahid\b/i],
  ["spotify", "Spotify", "🎵", /\bspotify\b/i],
  ["udemy", "Udemy", "🎓", /\budemy\b/i],
  ["vpn", "VPN", "🔒", /\b(?:vpn|expressvpn|nordvpn|surfshark|pandavpn|hotspot\s+shield)\b/i],
  ["warp", "Warp", "⌨️", /\bwarp\b/i],
  ["zoom", "Zoom", "📹", /\bzoom\b/i]
] as const;

export interface CatalogGroup { slug: string; name: string; icon: string }
const other: CatalogGroup = { slug: "other", name: "Other products", icon: "📦" };
export function getProductCatalogGroup(title: string): CatalogGroup {
  const match = groups.find(([, , , pattern]) => pattern.test(title));
  return match ? { slug: match[0], name: match[1], icon: match[2] } : other;
}
export function getCatalogGroup(slug: string): CatalogGroup | undefined {
  const match = groups.find(([id]) => id === slug);
  return match ? { slug: match[0], name: match[1], icon: match[2] } : slug === "other" ? other : undefined;
}
