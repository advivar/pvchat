// Routes utilisateurs : profil, avatar, styles, cles publiques E2EE et recherche d'utilisateurs

const express = require('express');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const busboy = require('busboy');

const authMiddleware = require('../middleware/auth');
const rateLimiter = require('../middleware/rateLimiter');
const userRepo = require('../db/repositories/userRepository');
const { USERNAME_REGEX, UPLOAD_DIR } = require('../config');

const router = express.Router();

const AVATAR_DIR = path.join(UPLOAD_DIR, 'avatars');

function ensureAvatarDir() {
    if (!fs.existsSync(AVATAR_DIR)) {
        fs.mkdirSync(AVATAR_DIR, { recursive: true });
    }
}

// 1. Sauvegarder la cle publique E2EE dans la base
router.put('/me/public-key', authMiddleware, async (req, res) => {
    const { public_key } = req.body;
    const userId = req.user.userId;

    if (!public_key) {
        return res.status(400).json({ error: 'Clé publique manquante.' });
    }

    try {
        await userRepo.updatePublicKey(userId, public_key);
        res.json({ message: 'Clé publique mise à jour avec succès.' });
    } catch (err) {
        console.error('Erreur MAJ clé publique :', err);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// 2. Régénération sécurisée des clés de chiffrement (avec confirmation par mot de passe)
router.post('/me/regenerate-keys', authMiddleware, rateLimiter(60000, 5), async (req, res) => {
    const { password, public_key } = req.body;
    const userId = req.user.userId;

    if (!password || !public_key) {
        return res.status(400).json({ error: 'Mot de passe et nouvelle clé publique requis.' });
    }

    try {
        const hash = await userRepo.getPasswordHash(userId);
        if (!hash || !(await bcrypt.compare(password, hash))) {
            return res.status(401).json({ error: 'Mot de passe incorrect.' });
        }

        await userRepo.updatePublicKey(userId, public_key);
        res.json({ message: 'Clés de chiffrement régénérées avec succès.' });
    } catch (err) {
        console.error('Erreur régénération clés :', err);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// 3. Mise à jour du profil (nom d'utilisateur, bio, préférences de thème)
router.patch('/me', authMiddleware, async (req, res) => {
    const userId = req.user.userId;
    const { username, bio, theme_preference } = req.body;

    if (username !== undefined) {
        const trimmedUsername = String(username).trim();
        if (!USERNAME_REGEX.test(trimmedUsername)) {
            return res.status(400).json({
                error: 'Le nom d\'utilisateur doit contenir entre 3 et 30 caractères (lettres, chiffres, tirets, points).'
            });
        }
    }

    try {
        const updated = await userRepo.updateProfile(userId, {
            username,
            bio: typeof bio === 'string' ? bio.slice(0, 160) : undefined,
            theme_preference
        });

        res.json({
            message: 'Profil mis à jour',
            user: {
                id: updated.id,
                userId: updated.id,
                username: updated.username,
                tag: updated.tag,
                avatar_url: updated.avatar_url,
                bio: updated.bio,
                theme_preference: updated.theme_preference
            }
        });
    } catch (err) {
        console.error('Erreur mise à jour profil :', err);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// 4. Changement de mot de passe du compte
router.put('/me/password', authMiddleware, rateLimiter(60000, 5), async (req, res) => {
    const userId = req.user.userId;
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
        return res.status(400).json({ error: 'Mots de passe requis.' });
    }

    if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 128) {
        return res.status(400).json({ error: 'Le nouveau mot de passe doit comporter entre 6 et 128 caractères.' });
    }

    try {
        const hash = await userRepo.getPasswordHash(userId);
        if (!hash || !(await bcrypt.compare(currentPassword, hash))) {
            return res.status(401).json({ error: 'Mot de passe actuel incorrect.' });
        }

        const newHash = await bcrypt.hash(newPassword, 10);
        await userRepo.updatePassword(userId, newHash);

        res.json({ message: 'Mot de passe modifié avec succès.' });
    } catch (err) {
        console.error('Erreur changement mot de passe :', err);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// 5. Upload de photo de profil (Avatar)
router.post('/me/avatar', authMiddleware, rateLimiter(60000, 10), (req, res) => {
    const userId = req.user.userId;
    ensureAvatarDir();

    let bb;
    try {
        bb = busboy({
            headers: req.headers,
            limits: { fileSize: 3 * 1024 * 1024, files: 1 } // Max 3 Mo
        });
    } catch (err) {
        return res.status(400).json({ error: 'Requête d\'upload invalide.' });
    }

    let fileUploaded = false;
    let savedFilePath = null;
    let savedFileName = null;
    let limitExceeded = false;
    let fileError = null;

    bb.on('file', (name, fileStream, info) => {
        const { filename, mimeType } = info;
        const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

        if (!allowedMimes.includes(mimeType.toLowerCase())) {
            fileError = 'Format d\'image non supporté (JPEG, PNG, WebP, GIF uniquement).';
            fileStream.resume();
            return;
        }

        fileUploaded = true;
        const ext = path.extname(filename || '').toLowerCase() || '.png';
        savedFileName = `avatar_${userId}_${Date.now()}${ext}`;
        savedFilePath = path.join(AVATAR_DIR, savedFileName);

        const writeStream = fs.createWriteStream(savedFilePath);

        fileStream.on('limit', () => {
            limitExceeded = true;
            writeStream.destroy();
            if (fs.existsSync(savedFilePath)) fs.unlinkSync(savedFilePath);
        });

        fileStream.pipe(writeStream);
    });

    bb.on('error', (err) => {
        console.error('Erreur busboy avatar :', err);
        if (savedFilePath && fs.existsSync(savedFilePath)) fs.unlinkSync(savedFilePath);
        if (!res.headersSent) res.status(500).json({ error: 'Erreur lors de l\'upload.' });
    });

    bb.on('close', async () => {
        if (limitExceeded) {
            return res.status(413).json({ error: 'L\'image dépasse la taille maximale autorisée (3 Mo).' });
        }

        if (fileError) {
            return res.status(400).json({ error: fileError });
        }

        if (!fileUploaded || !savedFileName) {
            return res.status(400).json({ error: 'Aucun fichier reçu.' });
        }

        try {
            // Supprime les anciens avatars de cet utilisateur
            try {
                const files = fs.readdirSync(AVATAR_DIR);
                for (const f of files) {
                    if (f.startsWith(`avatar_${userId}_`) && f !== savedFileName) {
                        fs.unlinkSync(path.join(AVATAR_DIR, f));
                    }
                }
            } catch (cleanupErr) {
                console.warn('Erreur nettoyage ancien avatar :', cleanupErr);
            }

            const avatarUrl = `/api/users/${userId}/avatar?v=${Date.now()}`;
            await userRepo.updateAvatar(userId, avatarUrl);

            res.json({
                message: 'Photo de profil mise à jour avec succès.',
                avatar_url: avatarUrl
            });
        } catch (dbErr) {
            console.error('Erreur BDD avatar :', dbErr);
            if (savedFilePath && fs.existsSync(savedFilePath)) fs.unlinkSync(savedFilePath);
            res.status(500).json({ error: 'Erreur serveur lors de la mise à jour.' });
        }
    });

    req.pipe(bb);
});

// 6. Suppression de la photo de profil (retour aux initiales)
router.delete('/me/avatar', authMiddleware, async (req, res) => {
    const userId = req.user.userId;

    try {
        ensureAvatarDir();
        const files = fs.readdirSync(AVATAR_DIR);
        for (const f of files) {
            if (f.startsWith(`avatar_${userId}_`)) {
                fs.unlinkSync(path.join(AVATAR_DIR, f));
            }
        }

        await userRepo.updateAvatar(userId, null);
        res.json({ message: 'Photo de profil supprimée.' });
    } catch (err) {
        console.error('Erreur suppression avatar :', err);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// 7. Servir l'avatar d'un utilisateur
router.get('/:id/avatar', async (req, res) => {
    const targetUserId = parseInt(req.params.id);
    if (isNaN(targetUserId)) {
        return res.status(400).json({ error: 'ID invalide.' });
    }

    try {
        ensureAvatarDir();
        const files = fs.readdirSync(AVATAR_DIR);
        const userAvatar = files.find(f => f.startsWith(`avatar_${targetUserId}_`));

        if (!userAvatar) {
            return res.status(404).json({ error: 'Aucun avatar personnalisé.' });
        }

        const filePath = path.join(AVATAR_DIR, userAvatar);
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: 'Fichier avatar introuvable.' });
        }

        const ext = path.extname(userAvatar).toLowerCase();
        const mimeMap = {
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.png': 'image/png',
            '.webp': 'image/webp',
            '.gif': 'image/gif'
        };

        res.setHeader('Content-Type', mimeMap[ext] || 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        fs.createReadStream(filePath).pipe(res);
    } catch (err) {
        console.error('Erreur lecture avatar :', err);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// 8. Suppression définitive du compte (avec vérification du mot de passe)
router.delete('/me', authMiddleware, rateLimiter(60000, 3), async (req, res) => {
    const userId = req.user.userId;
    const { password } = req.body;

    if (!password) {
        return res.status(400).json({ error: 'Mot de passe requis pour confirmer la suppression.' });
    }

    try {
        const hash = await userRepo.getPasswordHash(userId);
        if (!hash || !(await bcrypt.compare(password, hash))) {
            return res.status(401).json({ error: 'Mot de passe incorrect.' });
        }

        // Nettoyage des avatars physiques
        try {
            ensureAvatarDir();
            const files = fs.readdirSync(AVATAR_DIR);
            for (const f of files) {
                if (f.startsWith(`avatar_${userId}_`)) {
                    fs.unlinkSync(path.join(AVATAR_DIR, f));
                }
            }
        } catch (cleanupErr) {
            console.warn('Erreur suppression avatar compte :', cleanupErr);
        }

        await userRepo.deleteUser(userId);
        res.json({ message: 'Compte supprimé définitivement.' });
    } catch (err) {
        console.error('Erreur suppression compte :', err);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// 9. Recherche des utilisateurs pour autocompletion
router.get('/search', authMiddleware, async (req, res) => {
    const rawQuery = String(req.query.q || '').trim().slice(0, 50);
    if (!rawQuery) return res.json([]);

    try {
        const users = await userRepo.searchUsers(rawQuery, req.user.userId);
        res.json(users);
    } catch (err) {
        console.error('Erreur recherche users :', err);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// 10. Récupérer la clé publique E2EE d'un destinataire
router.get('/:id/public-key', authMiddleware, async (req, res) => {
    const targetUserId = parseInt(req.params.id);

    if (isNaN(targetUserId)) {
        return res.status(400).json({ error: 'ID utilisateur invalide.' });
    }

    try {
        const publicKey = await userRepo.getPublicKey(targetUserId);

        if (!publicKey) {
            return res.status(404).json({ error: 'Clé publique non trouvée.' });
        }

        res.json({ public_key: publicKey });
    } catch (err) {
        console.error('Erreur recup clé publique :', err);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
