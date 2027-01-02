// The auction guide expects the reader's generated Prisma client. This declares the
// two models that the guide describes.
declare module "@prisma/client" {
  export interface PrismaClient {
    auction: {
      create(input: { data: { title: string; category: string } }): Promise<{ id: string; title: string; category: string }>;
    };
    user: {
      findMany(input: { where: { interests: { has: string } }; select: { id: true } }): Promise<{ id: string }[]>;
    };
  }
}
