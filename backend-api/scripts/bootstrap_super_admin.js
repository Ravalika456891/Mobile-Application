#!/usr/bin/env node
/**
 * Provision the initial Super Admin account in PostgreSQL via environment variables.
 * No credentials are hardcoded in source control.
 *
 * PowerShell usage:
 *   $env:DATABASE_URL="postgresql://quickmart:quickmart@localhost:5432/quickmart"
 *   $env:SUPER_ADMIN_NAME="Store Owner"
 *   $env:SUPER_ADMIN_EMAIL="owner@yourcompany.com"
 *   $env:SUPER_ADMIN_PHONE="+919876543210"
 *   $env:SUPER_ADMIN_PASSWORD="StrongPassword@2026"
 *   node scripts/bootstrap_super_admin.js
 */
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

// Load QuickMart/backend-api/.env without overriding explicit shell variables
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

async function main() {
  const fullName = String(process.env.SUPER_ADMIN_NAME || '').trim();
  const email = String(process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const phoneE164 = String(process.env.SUPER_ADMIN_PHONE || '').trim();
  const password = String(process.env.SUPER_ADMIN_PASSWORD || '');

  if (!fullName || !email || !phoneE164 || !password) {
    console.error(
      'Missing required environment variables: SUPER_ADMIN_NAME, SUPER_ADMIN_EMAIL, SUPER_ADMIN_PHONE, SUPER_ADMIN_PASSWORD.'
    );
    process.exit(1);
  }

  if (
    password.length < 8 ||
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/\d/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    console.error(
      'SUPER_ADMIN_PASSWORD must be at least 8 characters with uppercase, lowercase, digit, and special character.'
    );
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const role = await prisma.role.upsert({
      where: { code: 'super_admin' },
      update: { displayName: 'Super Admin' },
      create: { code: 'super_admin', displayName: 'Super Admin' },
    });

    const passwordHash = await bcrypt.hash(password, 12);

    const existing = await prisma.user.findFirst({
      where: { OR: [{ email }, { phoneE164 }] },
    });

    let user;
    if (existing) {
      user = await prisma.user.update({
        where: { id: existing.id },
        data: {
          fullName,
          email,
          phoneE164,
          passwordHash,
          emailVerified: true,
          isActive: true,
        },
      });
    } else {
      user = await prisma.user.create({
        data: {
          fullName,
          email,
          phoneE164,
          passwordHash,
          emailVerified: true,
          isActive: true,
        },
      });
    }

    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: role.id } },
      update: {},
      create: { userId: user.id, roleId: role.id },
    });

    console.log(`Provisioned Super Admin account (${user.email}) with role 'super_admin'.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Failed to provision Super Admin:', err.message);
  process.exit(1);
});
