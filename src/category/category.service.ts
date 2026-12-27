// ========================================
// VERSION COMPATIBLE : category.service.ts
// Conserve l'ancienne API + ajoute les nouvelles fonctionnalités
// ========================================

import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class CategoryService {
  private readonly MAX_LEVEL = 4;

  constructor(private prisma: PrismaService) {}

  private slugify(value: string): string {
    return value
      .toLowerCase()
      .replace(/œ/g, 'oe')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  /* -------------------------------------------------------------------------- */
  /*                    MÉTHODES EXISTANTES (COMPATIBLES)                      */
  /* -------------------------------------------------------------------------- */

  /**
   * ✅ COMPATIBLE : findAll() retourne maintenant la liste PLATE par défaut
   * Pour avoir l'arbre, utiliser findAllTree()
   */
  async findAll() {
    // ✅ Retourne une liste plate pour compatibilité avec l'ancien code
    return this.prisma.category.findMany({
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: {
            products: true,
            vendors: true,
          },
        },
      },
    });
  }

  /** `parentId` vide : un nouveau rayon principal. */
  async create(rawName: string, parentId?: number | null) {
    const name = rawName.trim().replace(/\s+/g, ' ');
    const parent = parentId ? await this.findParent(parentId) : null;
    const level = (parent?.level ?? 0) + 1;
    if (level > this.MAX_LEVEL) throw this.tooDeep();
    await this.checkName(name, parent?.id ?? null);

    return this.prisma.category.create({
      data: {
        name,
        slug: await this.freeSlug(name, parent?.slug),
        level,
        parentId: parent?.id ?? null,
      },
    });
  }

  /** `parentId` absent : la catégorie reste à sa place ; null : elle devient un rayon principal. */
  async update(id: number, rawName: string, parentId?: number | null) {
    const category = await this.prisma.category.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('Catégorie introuvable');

    const name = rawName.trim().replace(/\s+/g, ' ');
    const newParentId =
      parentId === undefined ? category.parentId : parentId || null;
    let level = category.level;
    if (newParentId !== category.parentId) {
      const parent = newParentId ? await this.findParent(newParentId) : null;
      // On remonte jusqu'en haut : une catégorie ne peut pas se contenir elle-même.
      for (let up = parent; up; ) {
        if (up.id === id) {
          throw new BadRequestException(
            'Une catégorie ne peut pas être rangée dans elle-même',
          );
        }
        up = up.parentId ? await this.findParent(up.parentId) : null;
      }
      level = (parent?.level ?? 0) + 1;
      if (level + (await this.getMaxChildDepth(id)) > this.MAX_LEVEL) {
        throw this.tooDeep();
      }
    }
    await this.checkName(name, newParentId, id);

    const updated = await this.prisma.category.update({
      where: { id },
      data: { name, level, parentId: newParentId },
    });
    if (level !== category.level) await this.updateChildrenLevels(id, level);
    return updated;
  }

  private async findParent(id: number) {
    const parent = await this.prisma.category.findUnique({ where: { id } });
    if (!parent) throw new NotFoundException('Catégorie parente introuvable');
    return parent;
  }

  private tooDeep() {
    return new BadRequestException(
      `Il y a ${this.MAX_LEVEL} niveaux au maximum : choisissez une catégorie plus haute`,
    );
  }

  private async checkName(name: string, parentId: number | null, id?: number) {
    if (name.length < 2) {
      throw new BadRequestException('Le nom est trop court');
    }
    const twin = await this.prisma.category.findFirst({
      where: {
        parentId,
        name: { equals: name, mode: 'insensitive' },
        ...(id && { id: { not: id } }),
      },
    });
    if (twin) {
      throw new ConflictException(`« ${name} » existe déjà à cet endroit`);
    }
  }

  /** « Accessoires » peut exister dans plusieurs rayons : le nom du parent les distingue. */
  private async freeSlug(name: string, parentSlug?: string) {
    const base = [parentSlug, this.slugify(name) || 'rayon']
      .filter(Boolean)
      .join('-');
    for (let n = 1; ; n++) {
      const slug = n === 1 ? base : `${base}-${n}`;
      if (!(await this.prisma.category.findUnique({ where: { slug } }))) {
        return slug;
      }
    }
  }

  /** Supprime aussi les sous-catégories. Les produits restent, sans catégorie. */
  async remove(id: number) {
    const category = await this.prisma.category.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('Catégorie introuvable');
    return this.prisma.category.delete({ where: { id } });
  }

  /* -------------------------------------------------------------------------- */
  /*                    NOUVELLES MÉTHODES (FONCTIONNALITÉS AVANCÉES)         */
  /* -------------------------------------------------------------------------- */

  /** Une seule lecture légère, puis l'arbre se construit en mémoire. */
  private async findAllLight() {
    const list = await this.prisma.category.findMany({
      select: { id: true, name: true, slug: true, level: true, parentId: true },
    });
    return list.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }

  async findAllTree() {
    type Node = Awaited<ReturnType<typeof this.findAllLight>>[number] & {
      children: Node[];
    };
    const nodes = new Map<number, Node>(
      (await this.findAllLight()).map((c) => [c.id, { ...c, children: [] }]),
    );
    const roots: Node[] = [];
    for (const node of nodes.values()) {
      const parent = node.parentId ? nodes.get(node.parentId) : undefined;
      (parent?.children ?? roots).push(node);
    }
    return roots;
  }

  /** Liste simple, avec le chemin complet : « Mode > Vêtements homme > Pantalons ». */
  async findAllFlat() {
    const list = await this.findAllLight();
    const byId = new Map(list.map((c) => [c.id, c]));
    return list.map((category) => {
      const path = [category.name];
      let parent = category.parentId ? byId.get(category.parentId) : undefined;
      while (parent && path.length < this.MAX_LEVEL) {
        path.unshift(parent.name);
        parent = parent.parentId ? byId.get(parent.parentId) : undefined;
      }
      return { ...category, breadcrumb: path.join(' > ') };
    });
  }

  /**
   * ✅ NOUVELLE : Récupérer par slug
   */
  async findBySlug(slug: string) {
    const category = await this.prisma.category.findUnique({
      where: { slug },
      include: {
        children: true,
        parent: true,
        _count: {
          select: {
            products: true,
            vendors: true,
          },
        },
      },
    });

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    return category;
  }

  /**
   * ✅ NOUVELLE : Récupérer les enfants
   */
  async getChildren(parentId: number) {
    return this.prisma.category.findMany({
      where: { parentId },
      include: {
        _count: {
          select: {
            products: true,
            children: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  /* -------------------------------------------------------------------------- */
  /*                            HELPER METHODS                                  */
  /* -------------------------------------------------------------------------- */

  private async getMaxChildDepth(categoryId: number): Promise<number> {
    const children = await this.prisma.category.findMany({
      where: { parentId: categoryId },
      select: { id: true },
    });

    if (children.length === 0) return 0;

    const depths = await Promise.all(
      children.map((child) => this.getMaxChildDepth(child.id)),
    );

    return 1 + Math.max(...depths);
  }

  private async updateChildrenLevels(
    categoryId: number,
    parentLevel: number,
  ): Promise<void> {
    const children = await this.prisma.category.findMany({
      where: { parentId: categoryId },
    });

    for (const child of children) {
      const newLevel = parentLevel + 1;

      await this.prisma.category.update({
        where: { id: child.id },
        data: { level: newLevel },
      });

      await this.updateChildrenLevels(child.id, newLevel);
    }
  }
}
