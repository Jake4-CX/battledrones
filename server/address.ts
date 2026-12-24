/** Whose connection it is, as far as the limit on battles from one address goes (PUBLIC-GAMES.md "The server"). */
import { isIP } from "node:net";

/** An address as it is counted: IPv4 whole, IPv6 its first half (a home has all of the rest to itself). Null: none. */
function counted(text: string): string | null {
  const bare = text.trim().replace(/^\[(.*)\](:\d+)?$/, "$1").replace(/%.*$/, "").replace(/^::ffff:(?=\d+\.)/i, "").replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, "$1");
  if (isIP(bare) === 4) return bare;
  if (isIP(bare) !== 6) return null;
  const [head, tail] = bare.toLowerCase().split("::");
  const groups = (s: string | undefined) => (s ? s.split(":") : []);
  const front = groups(head), back = groups(tail);
  // (`::` stands for as many zeroes as are missing from the eight; a dotted end counts for two)
  const missing = tail === undefined ? 0 : 8 - front.length - back.length - (bare.includes(".") ? 1 : 0);
  return [...front, ...Array<string>(missing).fill("0"), ...back].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
}

/**
 * `remote`: where the connection comes from. With a `proxy` of ours in front that is the proxy, and the last
 * entry of X-Forwarded-For is who connected to it (whoever that is may have sent the entries before it).
 */
export function addressOf(remote: string | undefined, forwarded: string | undefined, proxy: boolean): string | null {
  return (proxy && forwarded ? counted(forwarded.split(",").at(-1)!) : null) ?? (remote ? counted(remote) : null);
}
