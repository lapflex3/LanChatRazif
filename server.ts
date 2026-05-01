import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import os from "os";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
    },
    maxHttpBufferSize: 5e7, // 50 MB limit for file uploads
  });

  const PORT = 3000;

  // Endpoint to get local IP addresses for LAN connection
  app.get("/api/network-info", (req, res) => {
    const interfaces = os.networkInterfaces();
    const addresses: string[] = [];
    
    for (const k in interfaces) {
      for (const k2 in interfaces[k]) {
        const address = interfaces[k]![k2];
        if (address.family === "IPv4" && !address.internal) {
          addresses.push(address.address);
        }
      }
    }
    
    res.json({ ips: addresses, port: PORT });
  });

  // Track connected users: socketId -> { username, currentRoom }
  const users: Record<string, { username: string, currentRoom: string }> = {};
  const rooms: Set<string> = new Set(["Utama", "Teknologi", "Santai"]);

  // Socket.io logic
  io.on("connection", (socket) => {
    console.log("A user connected:", socket.id);

    socket.on("user_join", (username) => {
      const defaultRoom = "Utama";
      users[socket.id] = { username, currentRoom: defaultRoom };
      socket.join(defaultRoom);
      
      // Update room list for all
      io.emit("update_room_list", Array.from(rooms));
      
      // Update user list for the room
      const roomUsers = Object.entries(users)
        .filter(([_, u]) => u.currentRoom === defaultRoom)
        .map(([id, u]) => ({ id, username: u.username }));
      io.to(defaultRoom).emit("update_user_list", roomUsers);
    });

    socket.on("join_room", (roomName) => {
      const userData = users[socket.id];
      if (!userData) return;

      const oldRoom = userData.currentRoom;
      socket.leave(oldRoom);
      
      userData.currentRoom = roomName;
      socket.join(roomName);
      rooms.add(roomName);

      // Notify all about new room if created
      io.emit("update_room_list", Array.from(rooms));

      // Update user list for old room
      const oldRoomUsers = Object.entries(users)
        .filter(([_, u]) => u.currentRoom === oldRoom)
        .map(([id, u]) => ({ id, username: u.username }));
      io.to(oldRoom).emit("update_user_list", oldRoomUsers);

      // Update user list for new room
      const newRoomUsers = Object.entries(users)
        .filter(([_, u]) => u.currentRoom === roomName)
        .map(([id, u]) => ({ id, username: u.username }));
      io.to(roomName).emit("update_user_list", newRoomUsers);
    });

    socket.on("send_message", (data) => {
      const userData = users[socket.id];
      const room = userData?.currentRoom || "Utama";
      
      // Broadcast message to clients in the same room
      io.to(room).emit("receive_message", {
        ...data,
        timestamp: new Date().toLocaleTimeString(),
        reactions: {},
      });
    });

    socket.on("add_reaction", ({ messageId, emoji, username }) => {
      const userData = users[socket.id];
      const room = userData?.currentRoom || "Utama";
      // Broadcast the reaction to clients in the room
      io.to(room).emit("update_reaction", { messageId, emoji, username });
    });

    // Typing Indicators
    socket.on("typing", (username) => {
      const userData = users[socket.id];
      const room = userData?.currentRoom || "Utama";
      socket.to(room).emit("user_typing", username);
    });

    socket.on("stop_typing", (username) => {
      const userData = users[socket.id];
      const room = userData?.currentRoom || "Utama";
      socket.to(room).emit("user_stop_typing", username);
    });

    // WebRTC Signaling
    socket.on("call_user", ({ userToCall, signalData, from, name, callType }) => {
      io.to(userToCall).emit("incoming_call", { signal: signalData, from, name, callType });
    });

    socket.on("answer_call", ({ to, signal }) => {
      io.to(to).emit("call_accepted", signal);
    });

    socket.on("ice_candidate", ({ to, candidate }) => {
      io.to(to).emit("ice_candidate", candidate);
    });

    socket.on("end_call", ({ to }) => {
      io.to(to).emit("call_ended");
    });

    socket.on("disconnect", () => {
      console.log("User disconnected:", socket.id);
      const userData = users[socket.id];
      if (userData) {
        const room = userData.currentRoom;
        delete users[socket.id];
        const roomUsers = Object.entries(users)
          .filter(([_, u]) => u.currentRoom === room)
          .map(([id, u]) => ({ id, username: u.username }));
        io.to(room).emit("update_user_list", roomUsers);
      }
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
