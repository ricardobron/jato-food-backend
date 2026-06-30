import { app, server } from './app';
import { setupWebsocket } from './websocket';

const PORT = process.env.PORT || 3333;

setupWebsocket(server);

server.listen(PORT, () => {
  console.log(`🚀 Rodando na porta ${PORT}`, new Date());
});
