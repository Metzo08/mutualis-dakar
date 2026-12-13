const express = require('express');
const router = express.Router();
const { query } = require('./db');
const { authenticateToken, requireRole } = require('./rbac');
const { parsePagination } = require('./pagination');

// 1. Partnerships Espace
// POST /api/partnerships (Public submission)
router.post('/api/partnerships', async (req, res) => {
  try {
    const { companyName, sector, contactPerson, email, phone, message } = req.body;
    if (!companyName || !contactPerson || !email || !phone || !message) {
      return res.status(400).json({ error: 'Veuillez remplir tous les champs obligatoires.' });
    }

    const date = new Date().toLocaleDateString('fr-FR');
    const result = await query(
      `INSERT INTO partnerships (company_name, sector, contact_person, email, phone, message, status, date)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7) RETURNING *`,
      [companyName, sector || 'mécénat', contactPerson, email, phone, message, date]
    );

    // Audit log
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['SOUMISSION_PARTENARIAT', phone, `Nouvelle demande de partenariat déposée par ${companyName} (${contactPerson}).`]
    );

    res.status(201).json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error('Erreur lors du dépôt de partenariat :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// GET /api/partnerships (Requires agent/admin authentication, list requests)
router.get('/api/partnerships', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { page, limit, offset } = parsePagination(req);
    const countRes = await query('SELECT COUNT(*) FROM partnerships');
    const total = parseInt(countRes.rows[0].count || '0', 10);

    const result = await query(
      'SELECT * FROM partnerships ORDER BY created_at DESC LIMIT $1 OFFSET $2',
      [limit, offset]
    );

    res.json({
      data: result.rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1, hasNext: page * limit < total, hasPrev: page > 1 }
    });
  } catch (err) {
    console.error('Erreur liste partenariats :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// PUT /api/partnerships/:id/status (Requires agent/admin, update status)
router.put('/api/partnerships/:id/status', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    if (!status) {
      return res.status(400).json({ error: 'Statut requis.' });
    }

    const pRes = await query('SELECT * FROM partnerships WHERE id = $1', [id]);
    if (pRes.rows.length === 0) {
      return res.status(404).json({ error: 'Demande introuvable.' });
    }
    const p = pRes.rows[0];

    const result = await query(
      'UPDATE partnerships SET status = $1 WHERE id = $2 RETURNING *',
      [status, id]
    );

    const actor = req.user.username || 'agent@cmu.sn';
    // Audit log
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['DECISION_PARTENARIAT', actor, `La demande de partenariat de ${p.company_name} a été passée au statut : ${status}.`]
    );

    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error('Erreur statut partenariat :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// DELETE /api/partnerships/:id (Delete partnership request)
router.delete('/api/partnerships/:id', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { id } = req.params;
    await query('DELETE FROM partnerships WHERE id = $1', [id]);
    res.json({ success: true, message: 'Demande de partenariat supprimée.' });
  } catch (err) {
    console.error('Erreur delete partnership :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// PUT /api/partnerships/:id (Modify partnership request)
router.put('/api/partnerships/:id', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const { companyName, sector, contactPerson, email, phone, message } = req.body;
    await query(
      `UPDATE partnerships 
       SET company_name = $1, sector = $2, contact_person = $3, email = $4, phone = $5, message = $6
       WHERE id = $7`,
      [companyName, sector, contactPerson, email, phone, message, id]
    );
    res.json({ success: true, message: 'Demande de partenariat modifiée.' });
  } catch (err) {
    console.error('Erreur update partnership :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// 2. Blog Espace
// GET /api/blog/articles (Public list)
router.get('/api/blog/articles', async (req, res) => {
  try {
    // Pagination serveur : le blog peut accumuler des centaines d'articles.
    // Sans LIMIT, la liste entière était renvoyée à chaque visite.
    const { page, limit, offset } = parsePagination(req);
    const countRes = await query('SELECT COUNT(*) FROM blog_articles');
    const total = parseInt(countRes.rows[0]?.count || '0', 10);
    const result = await query(
      `SELECT a.*, COUNT(c.id)::int as comment_count
       FROM blog_articles a
       LEFT JOIN blog_comments c ON c.article_id = a.id
       GROUP BY a.id
       ORDER BY a.date DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    res.json({
      data: result.rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1, hasNext: page * limit < total, hasPrev: page > 1 }
    });
  } catch (err) {
    console.error('Erreur liste articles de blog :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// POST /api/blog/articles (Requires agent/admin)
router.post('/api/blog/articles', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { titleFr, titleWo, author, roleFr, roleWo, avatar, readTimeFr, readTimeWo, previewFr, previewWo, contentFr, contentWo, imageUrl } = req.body;
    if (!titleFr || !titleWo || !author || !roleFr || !roleWo || !contentFr || !contentWo) {
      return res.status(400).json({ error: 'Veuillez remplir tous les champs obligatoires.' });
    }

    const date = Date.now();
    const result = await query(
      `INSERT INTO blog_articles (title_fr, title_wo, author, role_fr, role_wo, avatar, date, read_time_fr, read_time_wo, preview_fr, preview_wo, content_fr, content_wo, image_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
      [titleFr, titleWo, author, roleFr, roleWo, avatar || '🩺', date, readTimeFr || '5 min', readTimeWo || '5 min', previewFr || '', previewWo || '', contentFr, contentWo, imageUrl || null]
    );

    const actor = req.user.username || 'agent@cmu.sn';
    // Audit log
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['CREATION_ARTICLE_BLOG', actor, `Nouvel article publié par ${author} : "${titleFr}".`]
    );

    res.status(201).json({ success: true, article: result.rows[0] });
  } catch (err) {
    console.error('Erreur lors de la création de l\'article :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// PUT /api/blog/articles/:id (Modifier un article de blog)
router.put('/api/blog/articles/:id', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const { titleFr, titleWo, author, roleFr, roleWo, avatar, readTimeFr, readTimeWo, previewFr, previewWo, contentFr, contentWo, imageUrl } = req.body;

    const result = await query(
      `UPDATE blog_articles
       SET title_fr = COALESCE($1, title_fr),
           title_wo = COALESCE($2, title_wo),
           author = COALESCE($3, author),
           role_fr = COALESCE($4, role_fr),
           role_wo = COALESCE($5, role_wo),
           avatar = COALESCE($6, avatar),
           read_time_fr = COALESCE($7, read_time_fr),
           read_time_wo = COALESCE($8, read_time_wo),
           preview_fr = COALESCE($9, preview_fr),
           preview_wo = COALESCE($10, preview_wo),
           content_fr = COALESCE($11, content_fr),
           content_wo = COALESCE($12, content_wo),
           image_url = COALESCE($13, image_url)
       WHERE id = $14 RETURNING *`,
      [titleFr, titleWo || titleFr, author, roleFr, roleWo || roleFr, avatar, readTimeFr, readTimeWo || readTimeFr, previewFr, previewWo || previewFr, contentFr, contentWo || contentFr, imageUrl, id]
    );

    res.json({ success: true, article: result.rows ? result.rows[0] : null });
  } catch (err) {
    console.error('Erreur lors de la modification de l\'article :', err);
    res.status(500).json({ error: 'Erreur interne lors de la modification.' });
  }
});

// POST /api/blog/articles/:id/like (Increment like count)
router.post('/api/blog/articles/:id/like', async (req, res) => {
  try {
    const { id } = req.params;
    const { decrement } = req.body;
    const step = decrement ? -1 : 1;

    const result = await query(
      'UPDATE blog_articles SET likes = GREATEST(0, likes + $1) WHERE id = $2 RETURNING *',
      [step, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Article introuvable.' });
    }

    res.json({ success: true, likes: result.rows[0].likes });
  } catch (err) {
    console.error('Erreur like article :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// GET /api/blog/articles/:id/comments (Get comments)
router.get('/api/blog/articles/:id/comments', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query('SELECT * FROM blog_comments WHERE article_id = $1 ORDER BY created_at ASC', [id]);
    res.json(result.rows);
  } catch (err) {
    console.error('Erreur liste commentaires :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// POST /api/blog/articles/:id/comments (Post comment)
router.post('/api/blog/articles/:id/comments', async (req, res) => {
  try {
    const { id } = req.params;
    const { author, text } = req.body;
    if (!author || !text) {
      return res.status(400).json({ error: 'Auteur et texte requis.' });
    }

    const result = await query(
      'INSERT INTO blog_comments (article_id, author, text) VALUES ($1, $2, $3) RETURNING *',
      [id, author, text]
    );

    res.status(201).json({ success: true, comment: result.rows[0] });
  } catch (err) {
    console.error('Erreur création commentaire :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// 3. Galerie CSU
// GET /api/gallery (Public list)
router.get('/api/gallery', async (req, res) => {
  try {
    // Pagination serveur : la galerie peut contenir des centaines de médias,
    // chacun pouvant peser plusieurs centaines de Ko. Tout renvoyer figeait
    // la page sur mobile.
    const { page, limit, offset } = parsePagination(req);
    const countRes = await query('SELECT COUNT(*) FROM gallery_items');
    const total = parseInt(countRes.rows[0]?.count || '0', 10);
    const result = await query(
      'SELECT * FROM gallery_items ORDER BY created_at DESC LIMIT $1 OFFSET $2',
      [limit, offset]
    );
    res.json({
      data: result.rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1, hasNext: page * limit < total, hasPrev: page > 1 }
    });
  } catch (err) {
    console.error('Erreur liste galerie :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// POST /api/gallery (Super Admin / Agent - créer une activité)
router.post('/api/gallery', authenticateToken, requireRole('admin', 'agent'), async (req, res) => {
  try {
    const {
      image,
      category,
      title_fr,
      title_wo,
      description_fr,
      description_wo,
      location_fr,
      location_wo,
      date_fr,
      date_wo,
      impact_fr,
      impact_wo,
      tags
    } = req.body || {};

    if (!title_fr || !description_fr) {
      return res.status(400).json({ error: 'Le titre et la description sont obligatoires.' });
    }

    const { validateUploadedImage } = require('./uploadSecurity');
    const rawImg = String(image || '/csu_hero_bg_real.png').trim();
    const imgCheck = validateUploadedImage(rawImg);
    if (!imgCheck.ok) return res.status(400).json({ error: imgCheck.error });
    const safeImage = imgCheck.normalizedUrl;
    if (safeImage.length > 250) {
      await query('ALTER TABLE gallery_items ALTER COLUMN image TYPE TEXT').catch(() => {});
    }

    const safeTags = Array.isArray(tags)
      ? tags.map((t) => String(t).trim()).filter(Boolean)
      : String(tags || 'CSU, Sénégal')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);

    const result = await query(
      `INSERT INTO gallery_items
        (image, category, title_fr, title_wo, description_fr, description_wo, location_fr, location_wo, date_fr, date_wo, impact_fr, impact_wo, tags)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        safeImage,
        String(category || 'sensibilisation').trim(),
        String(title_fr).trim(),
        String(title_wo || title_fr).trim(),
        String(description_fr).trim(),
        String(description_wo || description_fr).trim(),
        String(location_fr || 'Sénégal').trim(),
        String(location_wo || location_fr || 'Sénégal').trim(),
        String(date_fr || new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })).trim(),
        String(date_wo || date_fr || new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })).trim(),
        String(impact_fr || 'Impact communautaire').trim(),
        String(impact_wo || impact_fr || 'Impact communautaire').trim(),
        safeTags.length > 0 ? safeTags : ['CSU']
      ]
    );

    res.status(201).json({ success: true, item: result.rows[0] });
  } catch (err) {
    console.error('Erreur création galerie :', err);
    res.status(500).json({ error: 'Erreur lors de l\'ajout à la galerie.' });
  }
});

// PUT /api/gallery/:id (Super Admin / Agent - modifier une activité)
router.put('/api/gallery/:id', authenticateToken, requireRole('admin', 'agent'), async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ error: 'Identifiant invalide.' });
    }
    const {
      image,
      category,
      title_fr,
      title_wo,
      description_fr,
      description_wo,
      location_fr,
      location_wo,
      date_fr,
      date_wo,
      impact_fr,
      impact_wo,
      tags
    } = req.body || {};

    if (!title_fr || !description_fr) {
      return res.status(400).json({ error: 'Le titre et la description sont obligatoires.' });
    }

    const { validateUploadedImage } = require('./uploadSecurity');
    const rawImg = String(image || '/csu_hero_bg_real.png').trim();
    const imgCheck = validateUploadedImage(rawImg);
    if (!imgCheck.ok) return res.status(400).json({ error: imgCheck.error });
    const safeImage = imgCheck.normalizedUrl;
    if (safeImage.length > 250) {
      await query('ALTER TABLE gallery_items ALTER COLUMN image TYPE TEXT').catch(() => {});
    }

    const safeTags = Array.isArray(tags)
      ? tags.map((t) => String(t).trim()).filter(Boolean)
      : String(tags || 'CSU')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);

    const result = await query(
      `UPDATE gallery_items
       SET image = $1,
           category = $2,
           title_fr = $3,
           title_wo = $4,
           description_fr = $5,
           description_wo = $6,
           location_fr = $7,
           location_wo = $8,
           date_fr = $9,
           date_wo = $10,
           impact_fr = $11,
           impact_wo = $12,
           tags = $13
       WHERE id = $14
       RETURNING *`,
      [
        safeImage,
        String(category || 'sensibilisation').trim(),
        String(title_fr).trim(),
        String(title_wo || title_fr).trim(),
        String(description_fr).trim(),
        String(description_wo || description_fr).trim(),
        String(location_fr || 'Sénégal').trim(),
        String(location_wo || location_fr || 'Sénégal').trim(),
        String(date_fr || '').trim(),
        String(date_wo || date_fr || '').trim(),
        String(impact_fr || '').trim(),
        String(impact_wo || impact_fr || '').trim(),
        safeTags.length > 0 ? safeTags : ['CSU'],
        id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Élément introuvable.' });
    }
    res.json({ success: true, item: result.rows[0] });
  } catch (err) {
    console.error('Erreur modification galerie :', err);
    res.status(500).json({ error: 'Erreur lors de la modification.' });
  }
});

// DELETE /api/gallery/:id (Super Admin / Agent - supprimer une activité)
router.delete('/api/gallery/:id', authenticateToken, requireRole('admin', 'agent'), async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ error: 'Identifiant invalide.' });
    }
    const result = await query('DELETE FROM gallery_items WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Élément introuvable.' });
    }
    res.json({ success: true, deletedId: id });
  } catch (err) {
    console.error('Erreur suppression galerie :', err);
    res.status(500).json({ error: 'Erreur lors de la suppression.' });
  }
});

// 4. Contenus Dynamiques
// GET /api/dynamic-content/:key
router.get('/api/dynamic-content/:key', async (req, res) => {
  try {
    const { key } = req.params;
    const result = await query('SELECT content FROM dynamic_content WHERE key = $1', [key]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Contenu introuvable.' });
    }
    res.json(result.rows[0].content);
  } catch (err) {
    console.error('Erreur contenu dynamique :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// PUT /api/dynamic-content/:key (Super Admin uniquement - mise à jour dynamique des pages institutionnelles/infos CSU)
router.put('/api/dynamic-content/:key', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { key } = req.params;
    const content = req.body && typeof req.body === 'object' ? req.body : null;
    if (!key || !content) {
      return res.status(400).json({ error: 'Clé et contenu JSON requis.' });
    }
    const result = await query(
      `INSERT INTO dynamic_content (key, content, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE
       SET content = EXCLUDED.content, updated_at = NOW()
       RETURNING key, content, updated_at`,
      [String(key).trim(), JSON.stringify(content)]
    );
    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    console.error('Erreur mise à jour contenu dynamique :', err);
    res.status(500).json({ error: 'Erreur lors de la mise à jour du contenu.' });
  }
});

// ============================================================================
// 5. MÉDECINS / PROFESSIONNELS DE SANTÉ (Télémédecine — 0 médecin démo en prod)
//    - Super Admin peut créer un professionnel de santé pour n'importe quel MSD
//    - Chaque MSD peut créer un médecin pour son propre département
// ============================================================================
async function ensureDoctorsTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS doctors_registry (
      id SERIAL PRIMARY KEY,
      full_name VARCHAR(180) NOT NULL,
      specialty VARCHAR(140) NOT NULL DEFAULT 'Médecine Générale',
      cnom_number VARCHAR(80) DEFAULT '',
      msd_department VARCHAR(120) NOT NULL DEFAULT 'Dakar',
      structure_name VARCHAR(200) DEFAULT '',
      phone VARCHAR(40) DEFAULT '',
      email VARCHAR(160) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      created_by VARCHAR(120) DEFAULT '',
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

router.get('/api/doctors', async (req, res) => {
  try {
    await ensureDoctorsTable();
    const dept = String(req.query.department || '').trim();
    const result = dept
      ? await query(
          `SELECT id, full_name, specialty, cnom_number, msd_department, structure_name, phone, email, is_active, created_at
           FROM doctors_registry
           WHERE is_active = TRUE AND LOWER(msd_department) = LOWER($1)
           ORDER BY created_at DESC`,
          [dept]
        )
      : await query(
          `SELECT id, full_name, specialty, cnom_number, msd_department, structure_name, phone, email, is_active, created_at
           FROM doctors_registry
           WHERE is_active = TRUE
           ORDER BY created_at DESC`
        );
    res.json({ doctors: result.rows });
  } catch (err) {
    console.error('Erreur liste médecins :', err);
    res.status(500).json({ error: 'Impossible de charger la liste des médecins.' });
  }
});

router.post('/api/doctors', authenticateToken, requireRole('admin', 'agent'), async (req, res) => {
  try {
    await ensureDoctorsTable();
    const bcrypt = require('bcrypt');
    const { fullName, specialty, cnomNumber, msdDepartment, structureName, phone, email, password } = req.body || {};
    if (!fullName || !email || !password) {
      return res.status(400).json({ error: 'Nom complet, e-mail et mot de passe sont obligatoires.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères.' });
    }

    const isSuperAdmin = String(req.user.role || '').toLowerCase().includes('super') || String(req.user.role || '').toLowerCase() === 'admin';
    const assignedDept = isSuperAdmin
      ? String(msdDepartment || 'Dakar').trim()
      : String(req.user.department || req.user.msdDepartment || msdDepartment || 'Dakar').trim();

    const hash = await bcrypt.hash(String(password), 10);
    const cleanEmail = String(email).trim().toLowerCase();

    const result = await query(
      `INSERT INTO doctors_registry (full_name, specialty, cnom_number, msd_department, structure_name, phone, email, password_hash, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, full_name, specialty, cnom_number, msd_department, structure_name, phone, email, is_active, created_at`,
      [
        String(fullName).trim(),
        String(specialty || 'Médecine Générale').trim(),
        String(cnomNumber || '').trim(),
        assignedDept,
        String(structureName || `MSD de ${assignedDept}`).trim(),
        String(phone || '').trim(),
        cleanEmail,
        hash,
        String(req.user.username || req.user.email || 'admin')
      ]
    );

    // Créer également l'accès de connexion dans la table agents si absente
    await query(
      `INSERT INTO agents (username, password_hash, full_name, role)
       VALUES ($1, $2, $3, 'medecin')
       ON CONFLICT (username) DO NOTHING`,
      [cleanEmail, hash, String(fullName).trim()]
    ).catch(() => {});

    res.status(201).json({ success: true, doctor: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Un professionnel de santé utilise déjà cette adresse e-mail.' });
    }
    console.error('Erreur création médecin :', err);
    res.status(500).json({ error: 'Erreur lors de la création du compte médecin.' });
  }
});

router.delete('/api/doctors/:id', authenticateToken, requireRole('admin', 'agent'), async (req, res) => {
  try {
    await ensureDoctorsTable();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Identifiant invalide.' });
    const del = await query('DELETE FROM doctors_registry WHERE id = $1 RETURNING email', [id]);
    if (del.rows.length === 0) return res.status(404).json({ error: 'Médecin introuvable.' });
    res.json({ success: true, deletedId: id });
  } catch (err) {
    console.error('Erreur suppression médecin :', err);
    res.status(500).json({ error: 'Erreur lors de la suppression.' });
  }
});

// ============================================================================
// 6. COMPTES MSD & SOUS-COMPTES (Super Admin crée les MSD, chaque MSD max 10 sous-comptes)
// ============================================================================
async function ensureMsdAccountsTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS msd_accounts (
      id SERIAL PRIMARY KEY,
      msd_name VARCHAR(160) NOT NULL,
      department VARCHAR(100) NOT NULL,
      account_type VARCHAR(30) NOT NULL DEFAULT 'msd_principal',
      full_name VARCHAR(160) NOT NULL,
      username VARCHAR(160) UNIQUE NOT NULL,
      role_label VARCHAR(100) NOT NULL DEFAULT 'Agent MSD',
      phone VARCHAR(40) DEFAULT '',
      created_by VARCHAR(120) DEFAULT '',
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

router.get('/api/msd-accounts', authenticateToken, requireRole('admin', 'agent'), async (req, res) => {
  try {
    await ensureMsdAccountsTable();
    const isSuperAdmin = String(req.user.role || '').toLowerCase().includes('super') || String(req.user.role || '').toLowerCase() === 'admin';
    const filterDept = String(req.query.department || '').trim();

    let result;
    if (isSuperAdmin && !filterDept) {
      result = await query('SELECT * FROM msd_accounts ORDER BY department ASC, account_type ASC, created_at DESC');
    } else {
      const dept = filterDept || String(req.user.department || 'Dakar').trim();
      result = await query(
        'SELECT * FROM msd_accounts WHERE LOWER(department) = LOWER($1) ORDER BY account_type ASC, created_at DESC',
        [dept]
      );
    }
    res.json({ accounts: result.rows, maxSubAccountsPerMsd: 10 });
  } catch (err) {
    console.error('Erreur liste comptes MSD :', err);
    res.status(500).json({ error: 'Erreur lors du chargement des comptes MSD.' });
  }
});

router.post('/api/msd-accounts', authenticateToken, requireRole('admin', 'agent'), async (req, res) => {
  try {
    await ensureMsdAccountsTable();
    const bcrypt = require('bcrypt');
    const { msdName, department, accountType, fullName, username, password, roleLabel, phone } = req.body || {};
    if (!department || !fullName || !username || !password) {
      return res.status(400).json({ error: 'Département, nom complet, identifiant et mot de passe sont obligatoires.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères.' });
    }

    const isSuperAdmin = String(req.user.role || '').toLowerCase().includes('super') || String(req.user.role || '').toLowerCase() === 'admin';
    const resolvedType = (accountType === 'msd_principal' && isSuperAdmin) ? 'msd_principal' : 'sous_compte';
    const cleanDept = String(department).trim();
    const cleanUser = String(username).trim().toLowerCase();

    // Règle stricte : maximum 10 sous-comptes par MSD
    if (resolvedType === 'sous_compte') {
      const countRes = await query(
        `SELECT COUNT(*)::int AS total FROM msd_accounts WHERE LOWER(department) = LOWER($1) AND account_type = 'sous_compte'`,
        [cleanDept]
      );
      if ((countRes.rows[0]?.total || 0) >= 10) {
        return res.status(400).json({
          error: `Quota atteint : le MSD de ${cleanDept} dispose déjà de 10 sous-comptes (maximum autorisé : 10).`
        });
      }
    }

    const hash = await bcrypt.hash(String(password), 10);
    const created = await query(
      `INSERT INTO msd_accounts (msd_name, department, account_type, full_name, username, role_label, phone, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        String(msdName || `MSD de ${cleanDept}`).trim(),
        cleanDept,
        resolvedType,
        String(fullName).trim(),
        cleanUser,
        String(roleLabel || (resolvedType === 'msd_principal' ? 'Responsable MSD' : 'Sous-compte MSD')).trim(),
        String(phone || '').trim(),
        String(req.user.username || 'admin')
      ]
    );

    // Synchroniser dans la table agents pour permettre la connexion immédiate
    await query(
      `INSERT INTO agents (username, password_hash, full_name, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, full_name = EXCLUDED.full_name`,
      [cleanUser, hash, String(fullName).trim(), resolvedType === 'msd_principal' ? 'Admin Régional' : 'agent']
    ).catch(() => {});

    res.status(201).json({ success: true, account: created.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Cet identifiant / e-mail est déjà utilisé.' });
    }
    console.error('Erreur création compte MSD :', err);
    res.status(500).json({ error: 'Erreur lors de la création du compte MSD.' });
  }
});

router.delete('/api/msd-accounts/:id', authenticateToken, requireRole('admin', 'agent'), async (req, res) => {
  try {
    await ensureMsdAccountsTable();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Identifiant invalide.' });
    const del = await query('DELETE FROM msd_accounts WHERE id = $1 RETURNING username', [id]);
    if (del.rows.length === 0) return res.status(404).json({ error: 'Compte introuvable.' });
    if (del.rows[0].username) {
      await query('DELETE FROM agents WHERE username = $1', [del.rows[0].username]).catch(() => {});
    }
    res.json({ success: true, deletedId: id });
  } catch (err) {
    console.error('Erreur suppression compte MSD :', err);
    res.status(500).json({ error: 'Erreur lors de la suppression.' });
  }
});

// ============================================================================
// 7. PLAIDOYERS DES MSD (Espace RSE & Parrainage -> Autorités & Mécènes)
// ============================================================================
async function ensurePlaidoyersTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS msd_plaidoyers (
      id SERIAL PRIMARY KEY,
      msd_name VARCHAR(160) NOT NULL DEFAULT 'MSD de Dakar',
      title VARCHAR(220) NOT NULL,
      recipient_name VARCHAR(180) NOT NULL,
      recipient_type VARCHAR(60) NOT NULL DEFAULT 'autorite',
      recipient_contact VARCHAR(160) DEFAULT '',
      beneficiaries_target INT DEFAULT 0,
      budget_fcfa BIGINT DEFAULT 0,
      message TEXT NOT NULL,
      status VARCHAR(40) NOT NULL DEFAULT 'transmis',
      created_by VARCHAR(120) DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

router.get('/api/plaidoyers', async (req, res) => {
  try {
    await ensurePlaidoyersTable();
    const result = await query('SELECT * FROM msd_plaidoyers ORDER BY created_at DESC LIMIT 100');
    res.json({ plaidoyers: result.rows });
  } catch (err) {
    console.error('Erreur liste plaidoyers :', err);
    res.status(500).json({ error: 'Impossible de charger les plaidoyers.' });
  }
});

router.post('/api/plaidoyers', authenticateToken, requireRole('admin', 'agent'), async (req, res) => {
  try {
    await ensurePlaidoyersTable();
    const { msdName, title, recipientName, recipientType, recipientContact, beneficiariesTarget, budgetFcfa, message } = req.body || {};
    if (!title || !recipientName || !message) {
      return res.status(400).json({ error: 'Objet du plaidoyer, destinataire et message sont obligatoires.' });
    }
    const result = await query(
      `INSERT INTO msd_plaidoyers
        (msd_name, title, recipient_name, recipient_type, recipient_contact, beneficiaries_target, budget_fcfa, message, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'transmis', $9)
       RETURNING *`,
      [
        String(msdName || 'MSD de Dakar').trim(),
        String(title).trim(),
        String(recipientName).trim(),
        String(recipientType || 'autorite').trim(),
        String(recipientContact || '').trim(),
        parseInt(beneficiariesTarget || 0, 10) || 0,
        parseInt(budgetFcfa || 0, 10) || 0,
        String(message).trim(),
        String(req.user.username || 'msd')
      ]
    );
    res.status(201).json({ success: true, plaidoyer: result.rows[0] });
  } catch (err) {
    console.error('Erreur création plaidoyer :', err);
    res.status(500).json({ error: 'Erreur lors de la création du plaidoyer.' });
  }
});

router.delete('/api/plaidoyers/:id', authenticateToken, requireRole('admin', 'agent'), async (req, res) => {
  try {
    await ensurePlaidoyersTable();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Identifiant invalide.' });
    await query('DELETE FROM msd_plaidoyers WHERE id = $1', [id]);
    res.json({ success: true, deletedId: id });
  } catch (err) {
    console.error('Erreur suppression plaidoyer :', err);
    res.status(500).json({ error: 'Erreur lors de la suppression du plaidoyer.' });
  }
});

module.exports = router;
