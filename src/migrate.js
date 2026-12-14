const { dbPath } = require("./config");
require("./db").openDb(dbPath).close();
console.log("Migrations applied to", dbPath);
