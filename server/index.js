import express from "express";
import http from "http";
import { Server } from "socket.io";

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: process.env.CLIENT_ORIGIN || "*", methods: ["GET", "POST"] }
});

const rooms = new Map();

io.on("connection", socket => {
  socket.on("room:join", ({ roomId, nickname }) => {
    if (!roomId) return;
    const room = rooms.get(roomId) || new Map();
    const peers = [...room.entries()].map(([id, name]) => ({ id, nickname: name }));
    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.nickname = String(nickname || "게이머").slice(0, 20);
    room.set(socket.id, socket.data.nickname);
    rooms.set(roomId, room);
    socket.emit("room:members", peers);
    socket.to(roomId).emit("peer:joined", { id: socket.id, nickname: socket.data.nickname });
  });

  socket.on("signal", ({ to, data }) => {
    if (typeof to === "string") io.to(to).emit("signal", { from: socket.id, data });
  });

  socket.on("room:leave", () => leave(socket));
  socket.on("disconnect", () => leave(socket));
});

function leave(socket) {
  const roomId = socket.data.roomId;
  if (!roomId) return;
  socket.to(roomId).emit("peer:left", { id: socket.id });
  const room = rooms.get(roomId);
  room?.delete(socket.id);
  if (room?.size === 0) rooms.delete(roomId);
  socket.leave(roomId);
  socket.data.roomId = null;
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "PARAVOICE signaling" }));
const port = process.env.PORT || 3001;
server.listen(port, () => console.log(`PARAVOICE signaling server: http://localhost:${port}`));
