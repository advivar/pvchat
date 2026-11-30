// Modale complète des options et paramètres de compte PVCHAT

import { state } from '../state.js';
import {
    apiGetMe,
    apiUpdateProfile,
    apiUploadAvatar,
    apiDeleteAvatar,
    apiChangePassword,
    apiRegenerateKeys,
    apiDeleteAccount
} from '../api.js';
import {
    generateKeyPair,
    storeLocalKeyPair,
    exportPublicKey,
    getLocalPrivateKey
} from '../crypto.js';
import {
    renderProfileLoggedIn,
    getAvatarColor,
    getInitials,
    normalizeAvatarUrl
} from '../ui.js';

let safetyNumberGenerated = false;

// Affiche un toast discret
export function showToast(message) {
    let toast = document.getElementById("toastNotice");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "toastNotice";
        toast.className = "toast-notice";
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("show");
    setTimeout(() => {
        toast.classList.remove("show");
    }, 2500);
}

function showFeedback(message, isError = false) {
    const feedback = document.getElementById("accountFeedback");
    if (!feedback) return;
    feedback.textContent = message;
    feedback.className = `settings-feedback ${isError ? "settings-feedback-error" : "settings-feedback-success"}`;
    feedback.hidden = false;
    feedback.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function clearFeedback() {
    const feedback = document.getElementById("accountFeedback");
    if (!feedback) return;
    feedback.hidden = true;
    feedback.textContent = "";
}

// Calcul de l'empreinte de sécurité (Safety Number) à partir de la clé publique
async function computeSafetyNumber(publicKeyB64) {
    if (!publicKeyB64) return "NON DISPONIBLE";
    try {
        const encoder = new TextEncoder();
        const data = encoder.encode(publicKeyB64);
        const hashBuffer = await window.crypto.subtle.digest("SHA-256", data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        const hex = hashArray.map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
        // 4 blocs de 4 caractères
        return `${hex.slice(0, 4)} - ${hex.slice(4, 8)} - ${hex.slice(8, 12)} - ${hex.slice(12, 16)}`;
    } catch {
        return "ERREUR CALCUL";
    }
}

// Applique le thème et l'accent enregistrés
export function applySavedPreferences() {
    const savedTheme = localStorage.getItem("pvchat_theme") || "default";
    if (savedTheme === "default") {
        document.documentElement.removeAttribute("data-theme");
    } else {
        document.documentElement.setAttribute("data-theme", savedTheme);
    }

    const savedAccent = localStorage.getItem("pvchat_accent");
    if (savedAccent) {
        document.documentElement.style.setProperty("--purple", savedAccent);
    }

    const savedFontSize = localStorage.getItem("pvchat_fontsize");
    if (savedFontSize) {
        const rootMessages = document.getElementById("messages");
        if (rootMessages) {
            rootMessages.style.fontSize = savedFontSize;
        }
    }
}

export function openAccountSettings(initialTab = "profile") {
    const modal = document.getElementById("accountSettingsModal");
    if (!modal) return;

    clearFeedback();
    syncAccountModalFields();
    switchTab(initialTab);

    modal.hidden = false;
}

export function closeAccountSettings() {
    const modal = document.getElementById("accountSettingsModal");
    if (modal) modal.hidden = true;
    clearFeedback();
}

function switchTab(tabId) {
    const tabBtns = document.querySelectorAll(".account-tab-btn");
    const tabPanes = document.querySelectorAll(".tab-pane");

    tabBtns.forEach(btn => {
        btn.classList.toggle("active", btn.dataset.tab === tabId);
    });

    tabPanes.forEach(pane => {
        pane.classList.toggle("active", pane.id === `tabPane${tabId.charAt(0).toUpperCase() + tabId.slice(1)}`);
    });

    clearFeedback();

    if (tabId === "crypto" && !safetyNumberGenerated) {
        updateCryptoTabDisplay();
    }
}

function syncAccountModalFields() {
    const u = state.currentUser;
    if (!u) return;

    // Champs de profil
    const usernameInput = document.getElementById("accountUsernameInput");
    const tagDisplay = document.getElementById("accountTagDisplay");
    const bioInput = document.getElementById("accountBioInput");
    const avatarPreview = document.getElementById("accountAvatarPreview");

    if (usernameInput) usernameInput.value = u.username || "";
    if (tagDisplay) tagDisplay.textContent = u.tag ? `#${u.tag}` : "#------";
    if (bioInput) bioInput.value = u.bio || "";

    if (avatarPreview) {
        avatarPreview.className = `account-avatar-preview ${getAvatarColor(u.username)}`;
        const safeAvatarUrl = normalizeAvatarUrl(u.avatar_url);
        if (safeAvatarUrl) {
            avatarPreview.innerHTML = `<img src="${safeAvatarUrl}" alt="${u.username}" class="avatar-img">`;
        } else {
            avatarPreview.textContent = getInitials(u.username);
        }
    }

    // Réinitialise les formulaires sensibles
    const curPwd = document.getElementById("accountCurrentPassword");
    const newPwd = document.getElementById("accountNewPassword");
    const confPwd = document.getElementById("accountConfirmPassword");
    if (curPwd) curPwd.value = "";
    if (newPwd) newPwd.value = "";
    if (confPwd) confPwd.value = "";

    const regenPwd = document.getElementById("accountRegenPassword");
    if (regenPwd) regenPwd.value = "";

    const deletePwd = document.getElementById("accountDeletePassword");
    if (deletePwd) deletePwd.value = "";

    // Sync des options de thème actives
    const currentTheme = localStorage.getItem("pvchat_theme") || u.theme_preference || "default";
    document.querySelectorAll(".theme-card").forEach(c => {
        c.classList.toggle("active", c.dataset.theme === currentTheme);
    });

    const currentAccent = localStorage.getItem("pvchat_accent") || "#8b5cf6";
    document.querySelectorAll(".accent-color-circle").forEach(c => {
        c.classList.toggle("active", c.dataset.color.toLowerCase() === currentAccent.toLowerCase());
    });
}

async function updateCryptoTabDisplay() {
    const codeEl = document.getElementById("accountSafetyNumber");
    if (!codeEl) return;

    codeEl.textContent = "Calcul en cours...";
    const pubKey = state.myPublicKeyBase64;
    const safetyNumber = await computeSafetyNumber(pubKey);
    codeEl.textContent = safetyNumber;
    safetyNumberGenerated = true;
}

export function initAccountModal() {
    applySavedPreferences();

    const modal = document.getElementById("accountSettingsModal");
    const closeBtn = document.getElementById("closeAccountModalBtn");

    if (closeBtn) {
        closeBtn.addEventListener("click", closeAccountSettings);
    }

    if (modal) {
        modal.addEventListener("click", (e) => {
            if (e.target === modal) closeAccountSettings();
        });
    }

    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && modal && !modal.hidden) {
            closeAccountSettings();
        }
    });

    // Navigation par onglets
    document.querySelectorAll(".account-tab-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            switchTab(btn.dataset.tab);
        });
    });

    // Copie du Tag
    const copyTagBtn = document.getElementById("copyAccountTagBtn");
    if (copyTagBtn) {
        copyTagBtn.addEventListener("click", () => {
            if (state.currentUser && state.currentUser.tag) {
                navigator.clipboard.writeText(`#${state.currentUser.tag}`);
                showToast("Identifiant unique copié !");
            }
        });
    }

    // Copie de l'empreinte de sécurité
    const copySafetyBtn = document.getElementById("copySafetyNumberBtn");
    if (copySafetyBtn) {
        copySafetyBtn.addEventListener("click", () => {
            const codeEl = document.getElementById("accountSafetyNumber");
            if (codeEl && codeEl.textContent) {
                navigator.clipboard.writeText(codeEl.textContent);
                showToast("Empreinte de sécurité copiée !");
            }
        });
    }

    // Upload d'avatar
    const avatarInput = document.getElementById("avatarFileInput");
    const uploadAvatarBtn = document.getElementById("uploadAvatarBtn");
    const deleteAvatarBtn = document.getElementById("deleteAvatarBtn");

    if (uploadAvatarBtn && avatarInput) {
        uploadAvatarBtn.addEventListener("click", () => avatarInput.click());
    }

    if (avatarInput) {
        avatarInput.addEventListener("change", async () => {
            const file = avatarInput.files && avatarInput.files[0];
            if (!file) return;

            if (file.size > 3 * 1024 * 1024) {
                showFeedback("L'image dépasse la taille maximale autorisée (3 Mo).", true);
                avatarInput.value = "";
                return;
            }

            try {
                showFeedback("Envoi de la photo de profil...");
                const res = await apiUploadAvatar(file);
                if (state.currentUser) {
                    state.currentUser.avatar_url = res.avatar_url;
                    renderProfileLoggedIn(state.currentUser);
                    syncAccountModalFields();
                }
                showFeedback("Photo de profil mise à jour avec succès !");
                showToast("Photo de profil enregistrée");
            } catch (err) {
                showFeedback(err.message, true);
            } finally {
                avatarInput.value = "";
            }
        });
    }

    if (deleteAvatarBtn) {
        deleteAvatarBtn.addEventListener("click", async () => {
            try {
                await apiDeleteAvatar();
                if (state.currentUser) {
                    state.currentUser.avatar_url = null;
                    renderProfileLoggedIn(state.currentUser);
                    syncAccountModalFields();
                }
                showFeedback("Photo de profil supprimée.");
                showToast("Photo de profil retirée");
            } catch (err) {
                showFeedback(err.message, true);
            }
        });
    }

    // Enregistrement des modifications de profil (nom & bio)
    const saveProfileBtn = document.getElementById("saveProfileBtn");
    if (saveProfileBtn) {
        saveProfileBtn.addEventListener("click", async () => {
            const usernameInput = document.getElementById("accountUsernameInput");
            const bioInput = document.getElementById("accountBioInput");

            const newUsername = usernameInput ? usernameInput.value.trim() : "";
            const newBio = bioInput ? bioInput.value.trim() : "";

            if (!newUsername || newUsername.length < 3) {
                showFeedback("Le nom d'utilisateur doit comporter au moins 3 caractères.", true);
                return;
            }

            try {
                saveProfileBtn.disabled = true;
                const res = await apiUpdateProfile({ username: newUsername, bio: newBio });
                if (res && res.user && state.currentUser) {
                    state.currentUser.username = res.user.username;
                    state.currentUser.bio = res.user.bio;
                    renderProfileLoggedIn(state.currentUser);
                    syncAccountModalFields();
                }
                showFeedback("Profil mis à jour avec succès !");
                showToast("Profil enregistré !");
            } catch (err) {
                showFeedback(err.message, true);
            } finally {
                saveProfileBtn.disabled = false;
            }
        });
    }

    // Changement de mot de passe
    const changePasswordBtn = document.getElementById("changePasswordBtn");
    if (changePasswordBtn) {
        changePasswordBtn.addEventListener("click", async () => {
            const currentPassword = (document.getElementById("accountCurrentPassword")?.value || "");
            const newPassword = (document.getElementById("accountNewPassword")?.value || "");
            const confirmPassword = (document.getElementById("accountConfirmPassword")?.value || "");

            if (!currentPassword) {
                showFeedback("Veuillez saisir votre mot de passe actuel.", true);
                return;
            }

            if (!newPassword || newPassword.length < 6) {
                showFeedback("Le nouveau mot de passe doit comporter au moins 6 caractères.", true);
                return;
            }

            if (newPassword !== confirmPassword) {
                showFeedback("Les deux nouveaux mots de passe ne correspondent pas.", true);
                return;
            }

            try {
                changePasswordBtn.disabled = true;
                await apiChangePassword(currentPassword, newPassword);
                showFeedback("Mot de passe modifié avec succès !");
                showToast("Mot de passe mis à jour");

                document.getElementById("accountCurrentPassword").value = "";
                document.getElementById("accountNewPassword").value = "";
                document.getElementById("accountConfirmPassword").value = "";
            } catch (err) {
                showFeedback(err.message, true);
            } finally {
                changePasswordBtn.disabled = false;
            }
        });
    }

    // Thèmes & Couleurs d'accentuation
    document.querySelectorAll(".theme-card").forEach(card => {
        card.addEventListener("click", () => {
            const theme = card.dataset.theme;
            document.querySelectorAll(".theme-card").forEach(c => c.classList.remove("active"));
            card.classList.add("active");

            if (theme === "default") {
                document.documentElement.removeAttribute("data-theme");
                localStorage.setItem("pvchat_theme", "default");
            } else {
                document.documentElement.setAttribute("data-theme", theme);
                localStorage.setItem("pvchat_theme", theme);
            }

            apiUpdateProfile({ theme_preference: theme }).catch(() => {});
            showToast(`Thème appliqué : ${card.querySelector("span")?.textContent || theme}`);
        });
    });

    document.querySelectorAll(".accent-color-circle").forEach(circle => {
        circle.addEventListener("click", () => {
            const color = circle.dataset.color;
            document.querySelectorAll(".accent-color-circle").forEach(c => c.classList.remove("active"));
            circle.classList.add("active");

            document.documentElement.style.setProperty("--purple", color);
            localStorage.setItem("pvchat_accent", color);
            showToast("Couleur d'accentuation mise à jour");
        });
    });

    // Taille de police
    document.querySelectorAll(".chat-font-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            const size = btn.dataset.size;
            document.querySelectorAll(".chat-font-btn").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");

            const messagesEl = document.getElementById("messages");
            if (messagesEl) messagesEl.style.fontSize = size;
            localStorage.setItem("pvchat_fontsize", size);
            showToast("Taille de police appliquée");
        });
    });

    // Sauvegarde de secours de la clé
    const downloadKeyBackupBtn = document.getElementById("downloadKeyBackupBtn");
    if (downloadKeyBackupBtn) {
        downloadKeyBackupBtn.addEventListener("click", async () => {
            const userId = state.currentUser ? state.currentUser.id : null;
            if (!userId) return;

            const privKeyB64 = localStorage.getItem(`pvchat_private_key_${userId}`);
            const pubKeyB64 = state.myPublicKeyBase64 || localStorage.getItem(`pvchat_public_key_${userId}`);

            if (!privKeyB64) {
                showFeedback("Aucune clé privée locale trouvée.", true);
                return;
            }

            const backupData = {
                app: "PVCHAT",
                version: "2.0",
                username: state.currentUser.username,
                tag: state.currentUser.tag,
                userId: userId,
                exported_at: new Date().toISOString(),
                public_key: pubKeyB64,
                private_key: privKeyB64
            };

            const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `pvchat_key_backup_${state.currentUser.username}_#${state.currentUser.tag}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);

            showToast("Clé de secours téléchargée !");
        });
    }

    // Régénération des clés de chiffrement E2EE
    const regenerateKeysBtn = document.getElementById("regenerateKeysBtn");
    if (regenerateKeysBtn) {
        regenerateKeysBtn.addEventListener("click", async () => {
            const pwdInput = document.getElementById("accountRegenPassword");
            const password = pwdInput ? pwdInput.value : "";

            if (!password) {
                showFeedback("Saisissez votre mot de passe pour confirmer la régénération de vos clés.", true);
                return;
            }

            const confirmAction = confirm(
                "ATTENTION : Régénérer vos clés de chiffrement empêchera la lecture des anciens messages archivés avec votre ancienne clé sur ce navigateur.\n\nVoulez-vous continuer ?"
            );
            if (!confirmAction) return;

            try {
                regenerateKeysBtn.disabled = true;
                showFeedback("Génération d'une nouvelle paire de clés ECDH P-256...");

                const userId = state.currentUser.id;
                const newKeyPair = await generateKeyPair();
                const newPublicKeyB64 = await exportPublicKey(newKeyPair.publicKey);

                // Enregistrement sur le serveur
                await apiRegenerateKeys(password, newPublicKeyB64);

                // Sauvegarde locale
                await storeLocalKeyPair(newKeyPair, userId);
                state.myPrivateKey = newKeyPair.privateKey;
                state.myPublicKeyBase64 = newPublicKeyB64;

                // Réinitialise les clés dérivées en cache pour les conversations
                if (Array.isArray(state.conversations)) {
                    state.conversations.forEach(c => {
                        delete c.sharedKey;
                        delete c._targetPubKeyPem;
                    });
                }

                safetyNumberGenerated = false;
                await updateCryptoTabDisplay();

                pwdInput.value = "";
                showFeedback("Nouvelle paire de clés régénérée et synchronisée avec succès !");
                showToast("Clés cryptographiques régénérées");
            } catch (err) {
                showFeedback(err.message, true);
            } finally {
                regenerateKeysBtn.disabled = false;
            }
        });
    }

    // Suppression définitive du compte
    const deleteAccountBtn = document.getElementById("deleteAccountBtn");
    if (deleteAccountBtn) {
        deleteAccountBtn.addEventListener("click", async () => {
            const pwdInput = document.getElementById("accountDeletePassword");
            const password = pwdInput ? pwdInput.value : "";

            if (!password) {
                showFeedback("Saisissez votre mot de passe pour confirmer la suppression définitive.", true);
                return;
            }

            const confirmName = prompt(
                `ÊTES-VOUS SÛR ? Cette action est IRRÉVERSIBLE.\n\nToutes vos discussions, messages et pièces jointes seront supprimés.\n\nPour confirmer, tapez votre nom d'utilisateur : "${state.currentUser.username}"`
            );

            if (confirmName !== state.currentUser.username) {
                showFeedback("Nom d'utilisateur incorrect. Suppression annulée.", true);
                return;
            }

            try {
                deleteAccountBtn.disabled = true;
                await apiDeleteAccount(password);

                // Purge totale
                localStorage.clear();
                alert("Votre compte a été définitivement supprimé. Merci d'avoir utilisé PVCHAT.");
                window.location.href = "login.html";
            } catch (err) {
                showFeedback(err.message, true);
                deleteAccountBtn.disabled = false;
            }
        });
    }
}

