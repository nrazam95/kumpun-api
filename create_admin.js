/* eslint-disable */
const crypto = require('crypto');
const readline = require('readline');
const { execSync } = require('child_process');

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const ask = (q) => new Promise((resolve) => rl.question(q, resolve));

async function main() {
    console.log("=========================================");
    console.log("   ADMIN USER CREATOR (Super Admin)      ");
    console.log("=========================================\n");

    const name = await ask('👤 Enter Full Name: ');
    const email = await ask('📧 Enter Email: ');
    const password = await ask('🔑 Enter Password: ');

    console.log("\nWhich environment?");
    console.log("  1. Staging");
    console.log("  2. Production (default)");
    const envChoice = await ask('Select [1/2]: ');

    rl.close();

    const isStaging = envChoice.trim() === '1';
    const dbName = isStaging ? 'volkstech-staging' : 'volkstech';
    const envName = isStaging ? 'STAGING' : 'PRODUCTION';
    const envFlag = isStaging ? '' : '--env production';

    // Hash password using SHA-256 Base64 (matches src/utils/auth.ts)
    const hash = crypto.createHash('sha256').update(password).digest('base64');

    // Escape single quotes for SQL
    const escape = (str) => str.replace(/'/g, "''");

    const sql = `INSERT INTO volkstech_admin_users (email, name, password_hash, role) VALUES ('${escape(email)}', '${escape(name)}', '${hash}', 'super_admin');`;

    console.log(`\n🚀 Creating Super Admin in ${envName} (${dbName})...\n`);

    // Use JSON.stringify to safely escape the SQL for shell
    const cmd = `npx wrangler d1 execute ${dbName} --command ${JSON.stringify(sql)} --remote ${envFlag}`;

    try {
        execSync(cmd, { stdio: 'inherit' });
        console.log("\n✅ SUCCESS! Super Admin user created.");
        console.log(`\n   Email: ${email}`);
        console.log(`   Role:  super_admin`);
        console.log("\nYou can now log in to the Admin Dashboard!");
    } catch (error) {
        console.log("\n❌ ERROR: Failed to create user.");
        console.log("   If 'UNIQUE constraint failed', this email already exists.");
    }
}

main();
