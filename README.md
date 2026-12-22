# DineGrid - Multi-Tenant Restaurant Management System

Welcome to DineGrid! This guide explains how PostgreSQL and Prisma ORM are set up in the project, how Firebase has been completely removed, and how you can configure your own PostgreSQL database and Prisma ORM from scratch.

---

## 1. Firebase Removal Summary
Firebase has been **completely removed** from the project. All Firebase packages (`firebase`, `@firebase/eslint-plugin-security-rules`), configuration files (`firebase-applet-config.json`, `firebase-blueprint.json`), security rules (`firestore.rules`, `firestore.rules.test.ts`), and SDK initialization code have been fully purged from the codebase. The application now runs cleanly with local persistent state and is fully prepared for PostgreSQL and Prisma ORM integration.

---

## 2. PostgreSQL & Prisma ORM Setup Guide

Follow these beginner-friendly steps to install PostgreSQL, configure Prisma ORM, and connect your database.

### Step 1: Install PostgreSQL
1. **Download PostgreSQL**: Visit the official [PostgreSQL Downloads page](https://www.postgresql.org/download/) and download PostgreSQL for your operating system (Windows, macOS, or Linux).
2. **Run Installer**: Follow the installation wizard. Remember the password you set for the default `postgres` superuser account (default port is usually `5432`).

### Step 2: Create a PostgreSQL Database
1. Open your terminal or pgAdmin tool.
2. Connect to PostgreSQL using psql:
   ```bash
   psql -U postgres
   ```
   *(Enter your superuser password when prompted)*
3. Create a new database for DineGrid:
   ```sql
   CREATE DATABASE dinegrid_db;
   ```
4. Verify the database was created:
   ```sql
   \l
   ```
5. Exit psql:
   ```bash
   \q
   ```

### Step 3: Configure the Database Connection String (`DATABASE_URL`)
In your `.env` file (located in the root directory), define your PostgreSQL connection string (`DATABASE_URL`) using the following format:
```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:PORT/DATABASE_NAME?schema=public"
```
*Example:*
```env
DATABASE_URL="postgresql://postgres:mysecretpassword@localhost:5432/dinegrid_db?schema=public"
```

### Step 4: Install and Configure Prisma ORM
Prisma ORM is already installed in `package.json` (`prisma` and `@prisma/client`). A template schema is provided at `prisma/schema.prisma`.

### Step 5: Initialize & Generate Prisma Client
1. Generate the Prisma Client types and query engine based on your schema:
   ```bash
   npx prisma generate
   ```
2. Run database migrations to sync your Prisma schema with your PostgreSQL database:
   ```bash
   npx prisma migrate dev --name init
   ```

### Step 6: Verify the Database Connection
You can test and inspect your database tables using Prisma Studio (a visual database browser):
```bash
npx prisma studio
```
This opens a local web interface at `http://localhost:5555` where you can view and manage your PostgreSQL tables.

---

## 3. Environment Variables (`.env`) Reference

Below is a detailed explanation of every environment variable in `.env.example` / `.env`:

1. **`DATABASE_URL`**
   - **Purpose**: The full connection string used by Prisma ORM to connect securely to your PostgreSQL database instance.
   - **Example Value**: `"postgresql://postgres:password@localhost:5432/dinegrid_db?schema=public"`
   - **How to Obtain**: Formulate this using your local or hosted PostgreSQL username, password, host, port, and database name.

2. **`WEBHOOK_SIGNING_SECRET`**
   - **Purpose**: A cryptographic HMAC signing secret. When external payment gateways or webhooks send requests to your server, this secret is used to sign and verify payloads (using SHA-256 HMAC signatures). This ensures incoming webhook notifications are authentic, untampered, and genuinely sent from authorized payment providers.
   - **Example Value**: `"whsec_random_secure_hex_or_string_here"`
   - **How to Generate**: Generate a secure random string (e.g., using `openssl rand -hex 32` in your terminal).

3. **`REDIS_URL`**
   - **Purpose**: The connection URL for a Redis instance. Redis is used in high-concurrency production environments for session caching, rate limiting, and real-time pub/sub caching across multiple backend worker nodes.
   - **Example Value**: `"redis://default:password@localhost:6379"`
   - **How to Obtain**: Set up a local Redis server (`redis-server`) or use a managed Redis provider (like Upstash or Redis Cloud).

4. **`NEXTAUTH_URL`**
   - **Purpose**: The canonical URL where your web application is hosted. Used by authentication and session cookies to ensure secure CSRF validation, callback routing, and cookie domain scoping.
   - **Example Value**: `"http://localhost:3000"`
   - **How to Obtain**: Set to your local development URL (`http://localhost:3000`) or your production deployment domain.

5. **`ENCRYPTION_KEY`**
   - **Purpose**: A secret symmetric encryption key used on the server side to securely encrypt sensitive third-party API credentials (such as payment gateway API keys) before storing them in the database.
   - **Example Value**: `"32_byte_hex_or_base64_secret_key"`
   - **How to Generate**: Generate a random 256-bit key via terminal (`openssl rand -hex 32`).

6. **`SUPER_ADMIN_PASSWORD`**
   - **Purpose**: The initial master password used to automatically claim and secure the Super Admin account on first server boot.
   - **Example Value**: `"YourSecureAdminPassword123!"`
   - **How to Generate**: Choose a strong alphanumeric password (minimum 8 characters).

7. **`GEMINI_API_KEY`**
   - **Purpose**: API key required for Gemini AI features and model calls.
   - **Example Value**: `"AIzaSy..."`
   - **How to Obtain**: Automatically injected by AI Studio or obtained from Google AI Studio console.

8. **`APP_URL`**
   - **Purpose**: The runtime service URL of the running application.
   - **Example Value**: `"https://your-app.run.app"`
   - **How to Obtain**: Automatically injected at runtime in Cloud Run / AI Studio environments.

---

## 4. What Was Preserved
- All core business logic, multi-tenant restaurant management features, KDS (Kitchen Display System), POS billing, Deals Management, Digital Display Screens, Customer Order Status Board, Framer Motion micro-interactions, invoice PDF exports, and Super Admin recharts revenue comparison analytics remain 100% intact and fully operational.
