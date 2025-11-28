// server.js
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: { origin: "*" }
});

// Раздаём статику
app.use(express.static(path.join(__dirname, 'public')));

// Хранилище комнат
const rooms = {};
const publicRooms = {}; // для отображения в списке

function generateMines(width, height, count, excludeX, excludeY) {
  const mines = new Set();
  while (mines.size < count) {
    const x = Math.floor(Math.random() * width);
    const y = Math.floor(Math.random() * height);
    if ((x === excludeX && y === excludeY) || mines.has(`${x},${y}`)) continue;
    mines.add(`${x},${y}`);
  }
  return mines;
}

function countMinesAround(x, y, mines, width, height) {
  let count = 0;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
        if (mines.has(`${nx},${ny}`)) count++;
      }
    }
  }
  return count;
}

io.on('connection', (socket) => {
  console.log('Player connected:', socket.id);

  // Получить список публичных комнат
  socket.on('getRooms', () => {
    const list = Object.values(publicRooms).map(room => ({
      id: room.id,
      name: room.name,
      hasPassword: !!room.password
    }));
    socket.emit('roomList', list);
  });

  // Создать комнату
  socket.on('createRoom', ({ name, password }) => {
    const roomId = 'room_' + Math.random().toString(36).substr(2, 9);
    const mines = generateMines(30, 100, 200, -1, -1);
    rooms[roomId] = {
      id: roomId,
      name,
      password: password || null,
      width: 30,
      height: 100,
      mines,
      revealed: new Set(),
      flagged: new Set(),
      gameOver: false,
      players: new Set()
    };
    // Если нет пароля — добавляем в публичный список
    if (!password) {
      publicRooms[roomId] = rooms[roomId];
    }
    socket.join(roomId);
    rooms[roomId].players.add(socket.id);
    socket.emit('init', {
      roomId,
      width: 30,
      height: 100,
      revealed: [],
      flagged: [],
      gameOver: false
    });
  });

  // Присоединиться к комнате
  socket.on('joinRoom', ({ roomId, password }) => {
    const room = rooms[roomId];
    if (!room) {
      socket.emit('joinError', 'Комната не найдена');
      return;
    }
    if (room.password && room.password !== password) {
      socket.emit('joinError', 'Неверный пароль');
      return;
    }
    socket.join(roomId);
    room.players.add(socket.id);
    socket.emit('init', {
      roomId,
      width: room.width,
      height: room.height,
      revealed: Array.from(room.revealed),
      flagged: Array.from(room.flagged),
      gameOver: room.gameOver
    });
  });

  // Открыть клетку
  socket.on('reveal', ({ roomId, x, y }) => {
    const room = rooms[roomId];
    if (!room || room.gameOver || room.revealed.has(`${x},${y}`)) return;
    if (room.flagged.has(`${x},${y}`)) return;

    if (room.mines.has(`${x},${y}`)) {
      room.gameOver = true;
      io.to(roomId).emit('gameOver', { winner: false, mines: Array.from(room.mines) });
      return;
    }

    const toReveal = [];
    const queue = [[x, y]];
    const visited = new Set();

    while (queue.length) {
      const [cx, cy] = queue.shift();
      const key = `${cx},${cy}`;
      if (visited.has(key)) continue;
      if (cx < 0 || cx >= 30 || cy < 0 || cy >= 100) continue;
      if (room.revealed.has(key)) continue;
      if (room.flagged.has(key)) continue;

      visited.add(key);
      room.revealed.add(key);
      const value = countMinesAround(cx, cy, room.mines, 30, 100);
      toReveal.push({ x: cx, y: cy, value });

      if (value === 0) {
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            if (dx === 0 && dy === 0) continue;
            queue.push([cx + dx, cy + dy]);
          }
        }
      }
    }

    io.to(roomId).emit('reveal', toReveal);

    // Проверка победы
    if (room.revealed.size + room.mines.size === 3000) {
      room.gameOver = true;
      io.to(roomId).emit('gameOver', { winner: true });
    }
  });

  // Флаг
  socket.on('toggleFlag', ({ roomId, x, y }) => {
    const room = rooms[roomId];
    if (!room || room.gameOver || room.revealed.has(`${x},${y}`)) return;
    const key = `${x},${y}`;
    if (room.flagged.has(key)) {
      room.flagged.delete(key);
    } else {
      room.flagged.add(key);
    }
    io.to(roomId).emit('flagUpdate', { x, y, flagged: room.flagged.has(key) });
  });

  // Отключение
  socket.on('disconnect', () => {
    // Удаляем игрока из комнат
    for (const roomId in rooms) {
      const room = rooms[roomId];
      if (room.players.has(socket.id)) {
        room.players.delete(socket.id);
        // Если комната пустая — удаляем
        if (room.players.size === 0) {
          delete rooms[roomId];
          delete publicRooms[roomId];
        }
        break;
      }
    }
    console.log('Player disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});