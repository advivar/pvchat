// Accès aux données de la table users

const { pool } = require('../pool');

// Génère un tag alphanumérique court (ex: ia6d6z)
function generateRandomTag(length = 6) {
    const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
    let tag = '';
    for (let i = 0; i < length; i++) {
        tag += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return tag;
}

async function createUser(username, passwordHash) {
    let attempts = 0;
    while (attempts < 5) {
        const tag = generateRandomTag(6);
        try {
            const result = await pool.query(
                'INSERT INTO users (username, tag, password_hash) VALUES ($1, $2, $3) RETURNING id, username, tag, created_at',
                [username.trim(), tag, passwordHash]
            );
            return result.rows[0];
        } catch (err) {
            // Collision de tag éventuelle (très rare) : réessaie
            if (err.code === '23505' && err.constraint === 'idx_users_tag') {
                attempts++;
                continue;
            }
            throw err;
        }
    }
    throw new Error('Impossible de générer un identifiant unique après plusieurs tentatives.');
}

async function findByUsername(identifier) {
    const trimmed = identifier.trim();
    const cleanTag = trimmed.startsWith('#') ? trimmed.slice(1).toLowerCase() : trimmed.toLowerCase();

    // Recherche d'abord par nom d'utilisateur ou tag
    const result = await pool.query(
        'SELECT * FROM users WHERE username = $1 OR LOWER(tag) = $2 LIMIT 1',
        [trimmed, cleanTag]
    );
    return result.rows[0] || null;
}

async function findById(id) {
    const result = await pool.query(
        'SELECT id, username, tag, avatar_url, bio, theme_preference, public_key, created_at FROM users WHERE id = $1',
        [id]
    );
    return result.rows[0] || null;
}

async function findByTag(tag) {
    const cleanTag = tag.trim().replace(/^#/, '').toLowerCase();
    const result = await pool.query(
        'SELECT id, username, tag, avatar_url, bio, theme_preference, public_key, created_at FROM users WHERE LOWER(tag) = $1',
        [cleanTag]
    );
    return result.rows[0] || null;
}

async function getPasswordHash(userId) {
    const result = await pool.query(
        'SELECT password_hash FROM users WHERE id = $1',
        [userId]
    );
    return result.rows[0] ? result.rows[0].password_hash : null;
}

async function updateProfile(userId, { username, bio, theme_preference }) {
    const updates = [];
    const values = [];
    let idx = 1;

    if (username !== undefined && typeof username === 'string' && username.trim().length > 0) {
        updates.push(`username = $${idx++}`);
        values.push(username.trim());
    }

    if (bio !== undefined && typeof bio === 'string') {
        updates.push(`bio = $${idx++}`);
        values.push(bio.trim().slice(0, 160));
    }

    if (theme_preference !== undefined && typeof theme_preference === 'string') {
        updates.push(`theme_preference = $${idx++}`);
        values.push(theme_preference.trim());
    }

    if (updates.length === 0) {
        return findById(userId);
    }

    values.push(userId);
    const query = `UPDATE users SET ${updates.join(', ')} WHERE id = $${idx} RETURNING id, username, tag, avatar_url, bio, theme_preference, public_key, created_at`;
    const result = await pool.query(query, values);
    return result.rows[0] || null;
}

async function updateAvatar(userId, avatarUrl) {
    const result = await pool.query(
        'UPDATE users SET avatar_url = $1 WHERE id = $2 RETURNING id, username, tag, avatar_url',
        [avatarUrl, userId]
    );
    return result.rows[0] || null;
}

async function updatePassword(userId, passwordHash) {
    await pool.query(
        'UPDATE users SET password_hash = $1 WHERE id = $2',
        [passwordHash, userId]
    );
}

async function deleteUser(userId) {
    // Les contraintes ON DELETE CASCADE s'occupent de conversations, messages, settings, attachments
    await pool.query('DELETE FROM users WHERE id = $1', [userId]);
}

async function updatePublicKey(userId, publicKey) {
    await pool.query(
        'UPDATE users SET public_key = $1 WHERE id = $2',
        [publicKey, userId]
    );
}

async function getPublicKey(userId) {
    const result = await pool.query(
        'SELECT public_key FROM users WHERE id = $1',
        [userId]
    );
    return result.rows[0] ? result.rows[0].public_key : null;
}

async function searchUsers(rawQuery, excludeUserId) {
    const query = rawQuery.trim();
    if (!query) return [];

    // Recherche par tag explicite "#ia6d6z"
    if (query.startsWith('#')) {
        const tagPart = query.slice(1).toLowerCase();
        const result = await pool.query(
            'SELECT id, username, tag, avatar_url FROM users WHERE LOWER(tag) LIKE $1 AND id != $2 ORDER BY username ASC LIMIT 10',
            [`${tagPart}%`, excludeUserId]
        );
        return result.rows;
    }

    // Recherche combinée "Pseudo#ia6d6z"
    if (query.includes('#')) {
        const [userPart, tagPart] = query.split('#');
        const result = await pool.query(
            'SELECT id, username, tag, avatar_url FROM users WHERE username ILIKE $1 AND LOWER(tag) LIKE $2 AND id != $3 ORDER BY username ASC LIMIT 10',
            [`%${userPart.trim()}%`, `${tagPart.trim().toLowerCase()}%`, excludeUserId]
        );
        return result.rows;
    }

    // Recherche générale (par nom ou tag)
    const result = await pool.query(
        'SELECT id, username, tag, avatar_url FROM users WHERE (username ILIKE $1 OR LOWER(tag) LIKE $2) AND id != $3 ORDER BY username ASC LIMIT 10',
        [`%${query}%`, `${query.toLowerCase()}%`, excludeUserId]
    );
    return result.rows;
}

module.exports = {
    createUser,
    findByUsername,
    findById,
    findByTag,
    getPasswordHash,
    updateProfile,
    updateAvatar,
    updatePassword,
    deleteUser,
    updatePublicKey,
    getPublicKey,
    searchUsers
};
