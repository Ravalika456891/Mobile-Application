'use strict';

const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const SRC = path.join(__dirname, '../src');

function walkControllers(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkControllers(full));
    else if (e.name.endsWith('.controller.ts')) out.push(full);
  }
  return out;
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const roles = await prisma.role.findMany({
      include: { permissions: { include: { permission: true } } },
      orderBy: { code: 'asc' },
    });
    console.log(`=== SEEDED ROLES (${roles.length}) ===`);
    for (const r of roles) {
      const perms = r.permissions.map((rp) => rp.permission.code).sort().join(', ');
      console.log(`- ${r.code} (${r.name}): ${perms || '(none)'}`);
    }

    const perms = await prisma.permission.findMany({ orderBy: { code: 'asc' } });
    console.log(`\n=== SEEDED PERMISSIONS (${perms.length}) ===`);
    console.log(perms.map((p) => p.code).join(', '));

    const audits = await prisma.auditLog.groupBy({
      by: ['action'],
      _count: { _all: true },
      orderBy: { _count: { action: 'desc' } },
      take: 15,
    });
    console.log('\n=== TOP AUDIT ACTIONS ===');
    for (const a of audits) {
      console.log(`- ${a.action}: ${a._count._all}`);
    }

    const controllers = walkControllers(SRC);
    console.log(`\n=== CONTROLLERS GUARD AUDIT (${controllers.length} files) ===`);
    const publicOrMixed = [];
    for (const file of controllers) {
      const rel = path.relative(SRC, file).replace(/\\/g, '/');
      const src = fs.readFileSync(file, 'utf8');
      const hasClassJwt = /@UseGuards\([^)]*JwtAuthGuard/.test(src.split('export class')[0]);
      const hasClassRoles = /@Roles\(/.test(src.split('export class')[0]);
      const methodMatches = src.match(/@(Get|Post|Put|Patch|Delete)\(/g) || [];
      const rolesMatches = src.match(/@Roles\([^)]*\)/g) || [];
      console.log(`- ${rel}: routes=${methodMatches.length}, classJwt=${hasClassJwt}, classRoles=${hasClassRoles}, roleDecorators=${rolesMatches.length}`);
      if (!hasClassJwt && !rel.includes('health') && !rel.includes('auth') && !rel.includes('catalog')) {
        publicOrMixed.push(rel);
      }
    }
    console.log('NON_CLASS_JWT_CONTROLLERS (review method-level guards):', publicOrMixed);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
