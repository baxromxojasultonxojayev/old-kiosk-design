const db = require("../../db");

export default function handler(req, res) {
  const users = db.prepare("SELECT * FROM users").all();
  res.status(200).json(users);
}