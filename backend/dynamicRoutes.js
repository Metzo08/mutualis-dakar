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

    const safeImage = String(image || '/csu_hero_bg_real.png').trim();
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

    const safeImage = String(image || '/csu_hero_bg_real.png').trim();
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

module.exports = router;
