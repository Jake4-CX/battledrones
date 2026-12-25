/** Whose connection it is, as far as the limit on battles from one address goes (PUBLIC-GAMES.md "The server"). */
import { isIP } from "node:net";

/** An address as it is counted: IPv4 whole, IPv6 its first half (a home has all of the rest to itself). Null: none. */
function counted(text: string): string | null {
  const bare = text.trim().replace(/^\[(.*)\](:\d+)?$/, "$1").replace(/%.*$/, "").replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, "$1");
  if (isIP(bare) === 4) return bare;
  if (isIP(bare) !== 6) return null;
  // the eight numbers of it: a dotted end is two of them, and `::` as many zeroes as are missing
  const hex = bare.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) => `${(+a * 256 + +b).toString(16)}:${(+c * 256 + +d).toString(16)}`);
  const [front, back] = hex.split("::").map((s) => (s ? s.split(":") : []));
  const all = (back ? [...front!, ...Array<string>(8 - front!.length - back.length).fill("0"), ...back] : front!).map((g) => parseInt(g, 16));
  // (an IPv4 address in IPv6 dress, as a server that listens to both sees it)
  if (all.slice(0, 5).every((n) => n === 0) && all[5] === 0xffff) return [all[6]! >> 8, all[6]! & 255, all[7]! >> 8, all[7]! & 255].join(".");
  return all.slice(0, 4).map((n) => n.toString(16)).join(":");
}

/**
 * `remote`: where the connection comes from. With a `proxy` of ours in front that is the proxy, and the last
 * entry of X-Forwarded-For is who connected to it (whoever that is may have sent the entries before it).
 */
export function addressOf(remote: string | undefined, forwarded: string | undefined, proxy: boolean): string | null {
  return (proxy && forwarded ? counted(forwarded.split(",").at(-1)!) : null) ?? (remote ? counted(remote) : null);
}
