import { handleTranscriptEvents } from './transcriptHandler.js';
import { logger } from '../utils/logger.js';

export function initSocketManager(io) {
  io.on('connection', (socket) => {
    logger.info(`Socket connected: ${socket.id}`);

    // Client joins a meeting room to receive targeted broadcasts
    socket.on('meeting:join', ({ meetingId }) => {
      socket.join(`meeting:${meetingId}`);
      socket.data.meetingId = meetingId;
      logger.debug(`Socket ${socket.id} joined meeting:${meetingId}`);
      socket.emit('meeting:joined', { meetingId, socketId: socket.id });
    });

    socket.on('meeting:leave', ({ meetingId }) => {
      socket.leave(`meeting:${meetingId}`);
      logger.debug(`Socket ${socket.id} left meeting:${meetingId}`);
    });

    handleTranscriptEvents(socket, io);

    socket.on('disconnect', (reason) => {
      logger.info(`Socket disconnected: ${socket.id}, reason: ${reason}`);
    });

    socket.on('error', (err) => {
      logger.error(`Socket error on ${socket.id}: ${err.message}`);
    });
  });
}
