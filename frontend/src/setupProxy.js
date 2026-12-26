// The recording stays on the developer's machine and out of the hosting build.
const path = require("path");

module.exports = function setupReplay(app) {
  const root = path.resolve(__dirname, "../../ai");
  for (const [url, file] of [
    ["/local/porch.mp4", "test_video.mp4"],
    ["/local/replay.json", ".runtime/replay.json"],
  ]) {
    app.get(url, (req, res) => {
      const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];
      if (
        !local.includes(req.socket.remoteAddress) ||
        !["localhost", "127.0.0.1", "[::1]"].includes(req.hostname)
      ) {
        return res.sendStatus(403);
      }
      res.set("Cache-Control", "private, no-store");
      res.set("Cross-Origin-Resource-Policy", "same-origin");
      res.sendFile(path.join(root, file), { dotfiles: "allow" });
    });
  }
};
