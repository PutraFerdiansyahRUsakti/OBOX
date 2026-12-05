const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

// Prioritaskan .env.local (hasil `neon deploy` di root atau backend) sebelum .env
const candidateEnvPaths = [
  path.resolve(__dirname, '../.env.local'),
  path.resolve(__dirname, '../../.env.local'),
  path.resolve(__dirname, '../.env'),
  path.resolve(__dirname, '../../.env'),
];

for (const envPath of candidateEnvPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}
