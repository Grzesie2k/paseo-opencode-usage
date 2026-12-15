import { z } from "zod";

export const inputSchema = z.object({ endpoint: z.string().url() }).strict();
export type Input = z.infer<typeof inputSchema>;
