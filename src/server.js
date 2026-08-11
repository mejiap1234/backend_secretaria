import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import bcrypt from "bcryptjs";
import { initDatabase, pool, query } from "./db.js";
import { createToken, requireAuth } from "./auth.js";

const app = express();
const PORT = Number(process.env.PORT || 4000);

app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      const allowed = (process.env.FRONTEND_URL || "http://localhost:5173")
        .split(",")
        .map((x) => x.trim());
      if (!origin || allowed.includes(origin)) return callback(null, true);
      return callback(new Error("Origen no autorizado por CORS"));
    },
  }),
);
app.use(express.json({ limit: "2mb" }));
app.use(morgan("dev"));

const asyncRoute = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);
const clean = (v) => (typeof v === "string" ? v.trim() : v);
const dateOrNull = (v) => v || null;
const numberOrZero = (v) => Number(v || 0);

app.get("/api/health", (req, res) => {
  res.json({ ok: true });
});

// ========================================
// REGISTRO DE USUARIO
// ========================================

app.post(
  "/api/auth/register",
  asyncRoute(async (req, res) => {
    const name = clean(req.body.name || "");
    const email = clean(req.body.email || "").toLowerCase();
    const password = String(req.body.password || "");

    if (!name) {
      return res.status(400).json({
        message: "Escribe tu nombre.",
      });
    }

    if (!email || !email.includes("@")) {
      return res.status(400).json({
        message: "Escribe un correo válido.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        message: "La contraseña debe tener mínimo 8 caracteres.",
      });
    }

    // Revisar si el correo ya existe
    const existing = await query(
      `SELECT id
     FROM users
     WHERE LOWER(email) = LOWER($1)
     LIMIT 1`,
      [email],
    );

    if (existing.rows[0]) {
      return res.status(409).json({
        message: "Ya existe una cuenta con ese correo.",
      });
    }

    // Cifrar contraseña
    const passwordHash = await bcrypt.hash(password, 12);

    // Guardar usuario en Neon
    const result = await query(
      `INSERT INTO users (
       name,
       email,
       password_hash,
       role,
       active
     )
     VALUES ($1, $2, $3, 'secretary', TRUE)
     RETURNING id, name, email`,
      [name, email, passwordHash],
    );

    const user = result.rows[0];

    return res.status(201).json({
      message: "Cuenta creada correctamente.",
      token: createToken(user),
      user,
    });
  }),
);

// ========================================
// INICIO DE SESIÓN
// ========================================

app.post(
  "/api/auth/login",
  asyncRoute(async (req, res) => {
    const email = clean(req.body.email || "").toLowerCase();
    const password = String(req.body.password || "");

    const result = await query(
      `SELECT
       id,
       name,
       email,
       password_hash,
       active
     FROM users
     WHERE LOWER(email) = LOWER($1)
     LIMIT 1`,
      [email],
    );

    const user = result.rows[0];

    if (
      !user ||
      !user.active ||
      !(await bcrypt.compare(password, user.password_hash))
    ) {
      return res.status(401).json({
        message: "Usuario o contraseña incorrectos.",
      });
    }

    const publicUser = {
      id: user.id,
      name: user.name,
      email: user.email,
    };

    return res.json({
      token: createToken(publicUser),
      user: publicUser,
    });
  }),
);

app.use("/api", requireAuth);

app.get(
  "/api/me",
  asyncRoute(async (req, res) => {
    const result = await query(
      "SELECT id,name,email,active FROM users WHERE id=$1",
      [req.user.id],
    );
    if (!result.rows[0]?.active)
      return res.status(401).json({ message: "Usuario no disponible." });
    return res.json({ user: result.rows[0] });
  }),
);

app.get(
  "/api/dashboard",
  asyncRoute(async (req, res) => {
    const [raffle, tasks, activities, meetings, notes] = await Promise.all([
      query(`SELECT COUNT(*) FILTER (WHERE status='available')::int AS available,
                  COUNT(*) FILTER (WHERE status='reserved')::int AS reserved,
                  COUNT(*) FILTER (WHERE status='paid')::int AS paid
           FROM raffle_entries`),
      query(`SELECT COUNT(*)::int AS total FROM tasks WHERE status <> 'done'`),
      query(
        `SELECT COUNT(*)::int AS total FROM activities WHERE status IN ('planned','in_progress')`,
      ),
      query(
        `SELECT id,title,meeting_date FROM meetings ORDER BY meeting_date DESC,id DESC LIMIT 3`,
      ),
      query(
        `SELECT id,title,is_important,created_at FROM secretary_notes ORDER BY is_important DESC,created_at DESC LIMIT 4`,
      ),
    ]);

    return res.json({
      raffle: raffle.rows[0],
      pendingTasks: tasks.rows[0].total,
      activeActivities: activities.rows[0].total,
      recentMeetings: meetings.rows,
      recentNotes: notes.rows,
    });
  }),
);

// =====================================================
// RIFAS
// =====================================================

// -----------------------------------------------------
// CONSULTAR TODAS LAS RIFAS
// -----------------------------------------------------

app.get(
  "/api/raffles",
  asyncRoute(async (req, res) => {
    const result = await query(`
    SELECT
  id,
  name,
  description,
  default_price,
  created_at
FROM raffles
  `);

    return res.json({
      raffles: result.rows,
    });
  }),
);

// -----------------------------------------------------
// CREAR NUEVA RIFA
// -----------------------------------------------------

app.post(
  "/api/raffles",
  asyncRoute(async (req, res) => {
    const name = clean(req.body.name || "");

    const description = clean(req.body.description || "") || null;

    const defaultPrice = Math.max(
      0,
      numberOrZero(req.body.defaultPrice || 20000),
    );

    if (!name) {
      return res.status(400).json({
        message: "Escribe el nombre de la rifa.",
      });
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // Crear la rifa

      const raffleResult = await client.query(
        `
      INSERT INTO raffles (
      name,
      description,
      default_price
     )
     VALUES ($1, $2, $3)
     RETURNING *
      `,
        [name, description, defaultPrice],
      );

      const raffle = raffleResult.rows[0];

      // Crear automáticamente los números 00 al 99

      await client.query(
        `
      INSERT INTO raffle_entries (
        raffle_id,
        number,
        price
      )

      SELECT
        $1,
        generate_series(0, 99),
        $2
      `,
        [raffle.id, defaultPrice],
      );

      await client.query("COMMIT");

      return res.status(201).json({
        message: "Rifa creada correctamente.",
        raffle,
      });
    } catch (error) {
      await client.query("ROLLBACK");

      throw error;
    } finally {
      client.release();
    }
  }),
);

// -----------------------------------------------------
// EDITAR UNA RIFA
// -----------------------------------------------------

app.put(
  "/api/raffles/:raffleId",
  asyncRoute(async (req, res) => {
    const raffleId = Number(req.params.raffleId);

    const name = clean(req.body.name || "");

    const description = clean(req.body.description || "") || null;

    const defaultPrice = Math.max(
      0,
      numberOrZero(req.body.defaultPrice || 20000),
    );

    if (!name) {
      return res.status(400).json({
        message: "Escribe el nombre de la rifa.",
      });
    }

    const result = await query(
      `
      UPDATE raffles

      SET
        name = $2,
        description = $3,
        default_price = $4

      WHERE id = $1

      RETURNING
        id,
        name,
        description,
        default_price,
        created_at
      `,
      [raffleId, name, description, defaultPrice],
    );

    if (!result.rows[0]) {
      return res.status(404).json({
        message: "La rifa no existe.",
      });
    }

    // Cambiar el precio solamente de los números
    // que todavía están disponibles.
    await query(
      `
      UPDATE raffle_entries

      SET
        price = $2,
        updated_at = NOW()

      WHERE raffle_id = $1
        AND status = 'available'
      `,
      [raffleId, defaultPrice],
    );

    return res.json({
      message: "Rifa actualizada correctamente.",
      raffle: result.rows[0],
    });
  }),
);

// -----------------------------------------------------
// ELIMINAR UNA RIFA
// -----------------------------------------------------

app.delete(
  "/api/raffles/:raffleId",
  asyncRoute(async (req, res) => {
    const raffleId = Number(req.params.raffleId);

    const result = await query(
      `
      DELETE FROM raffles

      WHERE id = $1

      RETURNING id, name
      `,
      [raffleId],
    );

    if (!result.rows[0]) {
      return res.status(404).json({
        message: "La rifa no existe.",
      });
    }

    return res.json({
      message: "Rifa eliminada correctamente.",
    });
  }),
);

// -----------------------------------------------------
// CONSULTAR LOS NÚMEROS DE UNA RIFA
// -----------------------------------------------------

app.get(
  "/api/raffles/:raffleId/numbers",
  asyncRoute(async (req, res) => {
    const raffleId = Number(req.params.raffleId);

    const raffleResult = await query(
      `
      SELECT
        id,
        name,
        default_price
      FROM raffles
      WHERE id = $1
      `,
      [raffleId],
    );

    if (!raffleResult.rows[0]) {
      return res.status(404).json({
        message: "Rifa no encontrada.",
      });
    }

    const result = await query(
      `
      SELECT
        rn.number,
        rn.status,
        rn.price,
        rn.notes,
        rn.reserved_at,
        rn.paid_at,
        rn.updated_at,

        p.id AS participant_id,
        p.full_name,
        p.phone,
        p.address

      FROM raffle_entries rn

      LEFT JOIN participants p
        ON p.id = rn.participant_id

      WHERE rn.raffle_id = $1

      ORDER BY rn.number
      `,
      [raffleId],
    );

    return res.json({
      raffle: raffleResult.rows[0],
      numbers: result.rows,
    });
  }),
);

// -----------------------------------------------------
// ASIGNAR / MODIFICAR UN NÚMERO
// -----------------------------------------------------

app.put(
  "/api/raffles/:raffleId/numbers/:number",
  asyncRoute(async (req, res) => {
    const raffleId = Number(req.params.raffleId);

    const raffleNumber = Number(req.params.number);

    if (
      !Number.isInteger(raffleNumber) ||
      raffleNumber < 0 ||
      raffleNumber > 99
    ) {
      return res.status(400).json({
        message: "Número de rifa no válido.",
      });
    }

    const fullName = clean(req.body.fullName || "");

    const phone = clean(req.body.phone || "") || null;

    const address = clean(req.body.address || "") || null;

    const status = ["reserved", "paid"].includes(req.body.status)
      ? req.body.status
      : "reserved";

    const price = Math.max(0, numberOrZero(req.body.price));

    const notes = clean(req.body.notes || "") || null;

    if (!fullName) {
      return res.status(400).json({
        message: "Escribe el nombre de la persona.",
      });
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // Buscar persona

      let participant = await client.query(
        `
          SELECT id
          FROM participants

          WHERE LOWER(full_name) =
                LOWER($1)

          AND COALESCE(phone, '') =
              COALESCE($2, '')

          ORDER BY id
          LIMIT 1
          `,
        [fullName, phone],
      );

      let participantId;

      if (participant.rows[0]) {
        participantId = participant.rows[0].id;

        await client.query(
          `
          UPDATE participants

          SET
            phone = $2,
            address = $3

          WHERE id = $1
          `,
          [participantId, phone, address],
        );
      } else {
        participant = await client.query(
          `
            INSERT INTO participants (
              full_name,
              phone,
              address
            )

            VALUES ($1, $2, $3)

            RETURNING id
            `,
          [fullName, phone, address],
        );

        participantId = participant.rows[0].id;
      }

      // Guardar número

      await client.query(
        `
        UPDATE raffle_entries

        SET
          participant_id = $3,
          status = $4,
          price = $5,
          notes = $6,

          reserved_at =
            COALESCE(
              reserved_at,
              NOW()
            ),

          paid_at =
            CASE
              WHEN $7::boolean
              THEN COALESCE(
                paid_at,
                NOW()
              )
              ELSE NULL
            END,

          updated_at = NOW()

        WHERE raffle_id = $1
          AND number = $2
        `,
        [
          raffleId,
          raffleNumber,
          participantId,
          status,
          price,
          notes,
          status === "paid",
        ],
      );

      await client.query("COMMIT");

      return res.json({
        message: "Número actualizado.",
      });
    } catch (error) {
      await client.query("ROLLBACK");

      throw error;
    } finally {
      client.release();
    }
  }),
);

// -----------------------------------------------------
// LIBERAR UN NÚMERO
// -----------------------------------------------------

app.delete(
  "/api/raffles/:raffleId/numbers/:number",
  asyncRoute(async (req, res) => {
    const raffleId = Number(req.params.raffleId);

    const raffleNumber = Number(req.params.number);

    await query(
      `
      UPDATE raffle_entries AS rn

      SET
        participant_id = NULL,
        status = 'available',
        price = r.default_price,
        reserved_at = NULL,
        paid_at = NULL,
        notes = NULL,
        updated_at = NOW()

      FROM raffles r

      WHERE rn.raffle_id = $1
        AND rn.number = $2
        AND r.id = rn.raffle_id
      `,
      [raffleId, raffleNumber],
    );

    return res.json({
      message: "Número liberado.",
    });
  }),
);

// REUNIONES / ACTAS
app.get(
  "/api/meetings",
  asyncRoute(async (req, res) => {
    const result = await query(
      "SELECT * FROM meetings ORDER BY meeting_date DESC,id DESC",
    );
    return res.json({ meetings: result.rows });
  }),
);

app.post(
  "/api/meetings",
  asyncRoute(async (req, res) => {
    const {
      title,
      meetingDate,
      meetingTime,
      location,
      attendees,
      topics,
      decisions,
      commitments,
      notes,
    } = req.body;
    if (!clean(title || ""))
      return res
        .status(400)
        .json({ message: "Escribe el título de la reunión." });
    const result = await query(
      `INSERT INTO meetings (title,meeting_date,meeting_time,location,attendees,topics,decisions,commitments,notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        clean(title),
        dateOrNull(meetingDate) || new Date().toISOString().slice(0, 10),
        meetingTime || null,
        clean(location || "") || null,
        clean(attendees || "") || null,
        clean(topics || "") || null,
        clean(decisions || "") || null,
        clean(commitments || "") || null,
        clean(notes || "") || null,
      ],
    );
    return res.status(201).json({ meeting: result.rows[0] });
  }),
);

app.put(
  "/api/meetings/:id",
  asyncRoute(async (req, res) => {
    const {
      title,
      meetingDate,
      meetingTime,
      location,
      attendees,
      topics,
      decisions,
      commitments,
      notes,
    } = req.body;
    const result = await query(
      `UPDATE meetings SET title=$2,meeting_date=$3,meeting_time=$4,location=$5,attendees=$6,topics=$7,decisions=$8,commitments=$9,notes=$10,updated_at=NOW()
     WHERE id=$1 RETURNING *`,
      [
        req.params.id,
        clean(title),
        dateOrNull(meetingDate),
        meetingTime || null,
        clean(location || "") || null,
        clean(attendees || "") || null,
        clean(topics || "") || null,
        clean(decisions || "") || null,
        clean(commitments || "") || null,
        clean(notes || "") || null,
      ],
    );
    if (!result.rows[0])
      return res.status(404).json({ message: "Reunión no encontrada." });
    return res.json({ meeting: result.rows[0] });
  }),
);

app.delete(
  "/api/meetings/:id",
  asyncRoute(async (req, res) => {
    await query("DELETE FROM meetings WHERE id=$1", [req.params.id]);
    return res.json({ message: "Reunión eliminada." });
  }),
);

// ACTIVIDADES
app.get(
  "/api/activities",
  asyncRoute(async (req, res) => {
    const result = await query(
      "SELECT * FROM activities ORDER BY activity_date NULLS LAST,id DESC",
    );
    return res.json({ activities: result.rows });
  }),
);

app.post(
  "/api/activities",
  asyncRoute(async (req, res) => {
    const { title, description, activityDate, status, responsible, budget } =
      req.body;
    const result = await query(
      `INSERT INTO activities (title,description,activity_date,status,responsible,budget)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [
        clean(title),
        clean(description || "") || null,
        dateOrNull(activityDate),
        ["planned", "in_progress", "completed", "cancelled"].includes(status)
          ? status
          : "planned",
        clean(responsible || "") || null,
        Math.max(0, numberOrZero(budget)),
      ],
    );
    return res.status(201).json({ activity: result.rows[0] });
  }),
);

app.put(
  "/api/activities/:id",
  asyncRoute(async (req, res) => {
    const { title, description, activityDate, status, responsible, budget } =
      req.body;
    const result = await query(
      `UPDATE activities SET title=$2,description=$3,activity_date=$4,status=$5,responsible=$6,budget=$7,updated_at=NOW() WHERE id=$1 RETURNING *`,
      [
        req.params.id,
        clean(title),
        clean(description || "") || null,
        dateOrNull(activityDate),
        status,
        clean(responsible || "") || null,
        Math.max(0, numberOrZero(budget)),
      ],
    );
    return res.json({ activity: result.rows[0] });
  }),
);

app.delete(
  "/api/activities/:id",
  asyncRoute(async (req, res) => {
    await query("DELETE FROM activities WHERE id=$1", [req.params.id]);
    return res.json({ message: "Actividad eliminada." });
  }),
);

// PENDIENTES
app.get(
  "/api/tasks",
  asyncRoute(async (req, res) => {
    const result = await query(
      `SELECT * FROM tasks ORDER BY CASE status WHEN 'pending' THEN 1 WHEN 'in_progress' THEN 2 ELSE 3 END,due_date NULLS LAST,id DESC`,
    );
    return res.json({ tasks: result.rows });
  }),
);

app.post(
  "/api/tasks",
  asyncRoute(async (req, res) => {
    const { title, description, status, priority, dueDate, responsible } =
      req.body;
    const result = await query(
      `INSERT INTO tasks (title,description,status,priority,due_date,responsible)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [
        clean(title),
        clean(description || "") || null,
        ["pending", "in_progress", "done"].includes(status)
          ? status
          : "pending",
        ["low", "medium", "high"].includes(priority) ? priority : "medium",
        dateOrNull(dueDate),
        clean(responsible || "") || null,
      ],
    );
    return res.status(201).json({ task: result.rows[0] });
  }),
);

app.put(
  "/api/tasks/:id",
  asyncRoute(async (req, res) => {
    const { title, description, status, priority, dueDate, responsible } =
      req.body;
    const result = await query(
      `UPDATE tasks SET title=$2,description=$3,status=$4,priority=$5,due_date=$6,responsible=$7,updated_at=NOW() WHERE id=$1 RETURNING *`,
      [
        req.params.id,
        clean(title),
        clean(description || "") || null,
        status,
        priority,
        dateOrNull(dueDate),
        clean(responsible || "") || null,
      ],
    );
    return res.json({ task: result.rows[0] });
  }),
);

app.delete(
  "/api/tasks/:id",
  asyncRoute(async (req, res) => {
    await query("DELETE FROM tasks WHERE id=$1", [req.params.id]);
    return res.json({ message: "Pendiente eliminado." });
  }),
);

// NOTAS
app.get(
  "/api/notes",
  asyncRoute(async (req, res) => {
    const result = await query(
      "SELECT * FROM secretary_notes ORDER BY is_important DESC,created_at DESC",
    );
    return res.json({ notes: result.rows });
  }),
);

app.post(
  "/api/notes",
  asyncRoute(async (req, res) => {
    const { title, content, category, isImportant } = req.body;
    const result = await query(
      `INSERT INTO secretary_notes (title,content,category,is_important) VALUES ($1,$2,$3,$4) RETURNING *`,
      [
        clean(title),
        clean(content),
        clean(category || "") || null,
        Boolean(isImportant),
      ],
    );
    return res.status(201).json({ note: result.rows[0] });
  }),
);

app.put(
  "/api/notes/:id",
  asyncRoute(async (req, res) => {
    const { title, content, category, isImportant } = req.body;
    const result = await query(
      `UPDATE secretary_notes SET title=$2,content=$3,category=$4,is_important=$5,updated_at=NOW() WHERE id=$1 RETURNING *`,
      [
        req.params.id,
        clean(title),
        clean(content),
        clean(category || "") || null,
        Boolean(isImportant),
      ],
    );
    return res.json({ note: result.rows[0] });
  }),
);

app.delete(
  "/api/notes/:id",
  asyncRoute(async (req, res) => {
    await query("DELETE FROM secretary_notes WHERE id=$1", [req.params.id]);
    return res.json({ message: "Nota eliminada." });
  }),
);

app.use((error, req, res, next) => {
  console.error(error);
  return res.status(500).json({
    message: "Ocurrió un error en el servidor.",
    detail: error.message,
  });
});

await initDatabase();
app.listen(PORT, () =>
  console.log(`API disponible en http://localhost:${PORT}`),
);
