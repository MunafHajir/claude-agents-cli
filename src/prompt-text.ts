/** Wraps text the user supplied, so it cannot close its own tag and pose as instructions. */
export function wrap(tag: string, text: string): string {
  return `<${tag}>\n${text.replace(new RegExp(`<(?=/?${tag}\\b)`, "gi"), "&lt;")}\n</${tag}>`;
}
