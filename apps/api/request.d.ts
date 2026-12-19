import "fastify";
declare module "fastify" {
  interface FastifyRequest {
    admin: boolean;
    actor: string;
  }
}
