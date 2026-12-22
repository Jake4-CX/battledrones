/**
 * How a browser check draws. Without the graphics card by default: that works on any machine, a server too, but
 * takes every core there is, at a priority of its own choosing, whatever the check was started with.
 * PW_GPU=1 draws with the card, as a player's browser does, and leaves the processor alone (the test lab uses it).
 */
export const GL_ARGS = process.env.PW_GPU ? ["--ignore-gpu-blocklist"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
