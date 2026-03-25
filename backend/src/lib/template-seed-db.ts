import { prisma } from "./prisma";
import { getTemplateSeedByKey, TEMPLATE_SEEDS } from "./template-seeds";

export async function ensureTemplatesSeeded(): Promise<void> {
  const count = await prisma.template.count();
  if (count > 0) return;

  await prisma.template.createMany({
    data: TEMPLATE_SEEDS.map((t) => ({
      name: t.key,
      // Prisma's Json type is stricter than Record<string, unknown>; casting is fine for controlled seeds.
      theme: t.theme as any,
    })),
  });
}

export async function ensureTemplateExistsByKey(key: string): Promise<string | null> {
  const existing = await prisma.template.findFirst({ where: { name: key }, select: { id: true } });
  if (existing) return existing.id;

  const seed = getTemplateSeedByKey(key);
  if (!seed) return null;

  const created = await prisma.template.create({
    data: { name: seed.key, theme: seed.theme as any },
  });
  return created.id;
}

