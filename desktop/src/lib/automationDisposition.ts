/** Accept explicit terminal labels, including older Markdown-formatted reports. */
export function reportedAutomationBlock(response: string): boolean {
  const lines = response.trim().split(/\r?\n/);
  const plain = (line: string) => line.trim().replace(/^#{1,6}\s+/, '').replace(/[*_`]/g, '').trim();
  if (/^blocked\b/i.test(plain(lines[0]))) return true;
  return lines.some(line => /^(?:(?:cerberus[ _]?disposition|disposition|status|result)\s*[:=]\s*)?blocked(?:[.!]?|\s*[—–-]\s+.*)$/i.test(plain(line)));
}
