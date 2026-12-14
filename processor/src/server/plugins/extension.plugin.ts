import { FastifyInstance } from 'fastify';
import { extensionRoute } from '../../routes/extension.route';

export default async function (server: FastifyInstance) {
  await server.register(extensionRoute, {
    prefix: '/extensions',
  });
}
