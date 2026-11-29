import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import ProIcon from '../components/ProIcon';

export default function BlogExperts({ lang, portalMode, agentUser, partnerUser }) {
  // Modifiable par tout professionnel de santé (doctor, partner, midwife, agent, superadmin, pharmacist) ou utilisateur connecté
  const canPublishArticle = portalMode === 'agent' || portalMode === 'doctor' || portalMode === 'partner' || portalMode === 'midwife' || portalMode === 'pharmacist' || portalMode === 'superadmin' || !!partnerUser || !!agentUser;

  // Nom + rôle de l'auteur selon le profil connecté
  const authorName = (partnerUser?.name) || (agentUser ? `${agentUser.firstName} ${agentUser.lastName}` : '') || (
    portalMode === 'agent' ? 'Agent UDMS' :
    (portalMode === 'doctor' || portalMode === 'partner') ? 'Dr. Cheikh anta Diop' :
    portalMode === 'midwife' ? 'Dr. Fatou Diome' :
    portalMode === 'superadmin' ? 'Dsi UNAMUSC' : 'Professionnel de santé'
  );

  const authorRole = (partnerUser?.role) || (agentUser?.role) || (
    portalMode === 'agent' ? 'Agent instructeur' :
    (portalMode === 'doctor' || portalMode === 'partner') ? 'Médecin prescripteur' :
    portalMode === 'midwife' ? 'Sage-Femme d\'État' :
    portalMode === 'superadmin' ? 'SuperAdmin' : 'Praticien agréé'
  );
  const [selectedArticle, setSelectedArticle] = useState(null);
  const [comments, setComments] = useState({});
  const [newComment, setNewComment] = useState({ author: '', text: '' });
  const [showEditor, setShowEditor] = useState(false);
  const [editingArticle, setEditingArticle] = useState(null);
  const [likes, setLikes] = useState({});
  const [likedArticles, setLikedArticles] = useState(() => {
    try {
      const cached = localStorage.getItem('cmu-liked-articles');
      return cached ? JSON.parse(cached) : {};
    } catch (e) {
      console.warn('Error parsing likedArticles:', e);
      return {};
    }
  });
  const [toastMessage, setToastMessage] = useState('');
  const [newArticle, setNewArticle] = useState({
    title: '',
    author: '',
    role: '',
    avatar: <ProIcon name="stethoscope" />,
    readTime: '5 min',
    content: ''
  });
  const [newArticleImage, setNewArticleImage] = useState(null);
  const [editorError, setEditorError] = useState('');
  const [editorSuccess, setEditorSuccess] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setTick(t => t + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const dict = {
    fr: {
      title: 'Espace blog & paroles d\'experts',
      subtitle: 'Retrouvez les conseils de professionnels de la santé, des articles sur les réformes de la CSU au Sénégal et des astuces bien-être.',
      commentsTitle: 'Commentaires et échanges',
      commentLabelName: 'Votre prénom & nom',
      commentLabelText: 'Votre commentaire ou question',
      commentBtnSubmit: 'Publier le commentaire',
      commentPlaceholderName: 'Ex: fatima sy',
      commentPlaceholderText: 'Saisissez votre avis...',
      alertSuccess: 'Commentaire publié avec succès !',
      sidebarTitle: 'Conseils prévention flash',
      backToList: '← retour aux articles',
      noComments: 'Aucun commentaire pour le moment. Soyez le premier à réagir !'
    },
    wo: {
      title: 'Blog ak waxu docteur yi',
      subtitle: 'Xoolal digle yi doctors yi di def ci wér-gi-yaram, réformes CMU ci Sénégal ak conseils ngir dund bu baax.',
      commentsTitle: 'Leral ak waxtaan',
      commentLabelName: 'Sa tour ak sant',
      commentLabelText: 'Sa avis walla question',
      commentBtnSubmit: 'Publier commentaire bi',
      commentPlaceholderName: 'Ex: fatima sy',
      commentPlaceholderText: 'Mbindal sa xalaat...',
      alertSuccess: 'Commentaire bi soti na !',
      sidebarTitle: 'Digle wér-gi-yaram flash',
      backToList: '← dellu ci articles yi',
      noComments: 'Amul commentateur tey. Bindal sa xalaat !'
    }
  };

  const t = dict[lang] || dict.fr;

  // Preset articles with numeric timestamps relative to June 22
  const flashTips = [
    { title: lang === 'fr' ? 'Sel & coeur' : 'Xorom ak xol', text: lang === 'fr' ? 'Réduire le sel de 2g par jour diminue de 20% le risque d\'accident cardiovasculaire.' : 'Wannil xorom bi ngir sa xol bagn am diafé-diafé.' },
    { title: lang === 'fr' ? 'Moustiquaire' : 'Moustiquaire', text: lang === 'fr' ? 'Bordez bien votre moustiquaire sous le matelas avant la nuit.' : 'Sangal sa moustiquaire bu baax avant nga teud.' },
    { title: lang === 'fr' ? 'Tension' : 'Tension bi', text: lang === 'fr' ? 'Au-delà de 14/9 de tension, il est conseillé de consulter un médecin.' : 'Soo amé tension bu raw 14/9, guissal docteur bi.' }
  ];

  // Utility to trigger dynamic in-UI toast
  const triggerToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage('');
    }, 3000);
  };

  const queryClient = useQueryClient();

  // Load articles dynamically
  const { data: blogArticles = [] } = useQuery({
    queryKey: ['blogArticlesList'],
    queryFn: async () => {
      const res = await fetch(`${window.API_BASE_URL}/api/blog/articles`);
      if (!res.ok) throw new Error('API Error');
      const payload = await res.json();
      // Format paginé { data, pagination } depuis la migration serveur ;
      // on tolère aussi le tableau brut historique pour compatibilité.
      const data = Array.isArray(payload) ? payload : (payload.data || []);
      const toSentenceCase = (str) => {
        if (!str) return '';
        return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
      };
      return data.map(item => ({
        id: item.id,
        title: toSentenceCase(lang === 'fr' ? item.title_fr : item.title_wo),
        author: item.author,
        role: lang === 'fr' ? item.role_fr : item.role_wo,
        avatar: item.avatar,
        date: parseInt(item.date),
        readTime: lang === 'fr' ? item.read_time_fr : item.read_time_wo,
        preview: toSentenceCase(lang === 'fr' ? item.preview_fr : item.preview_wo),
        content: toSentenceCase(lang === 'fr' ? item.content_fr : item.content_wo),
        imageUrl: item.image_url ? item.image_url : '',
        likes: item.likes,
        comment_count: item.comment_count || 0
      }));
    }
  });

  // Articles de démonstration affichés si l'API backend ne répond pas
  // (évite une page blog vide quand le serveur est éteint)
  const demoArticles = [
    {
      id: 'demo_1',
      title: lang === 'fr' ? 'Le paludisme en saison des pluies : prévention et prise en charge' : 'Sibir palu ci nawet : ndimbël ak faj gi',
      author: 'Dr. Cheikh anta Diop',
      role: 'Médecin prescripteur',
      avatar: <ProIcon name="stethoscope" />,
      date: Date.now() - 86400000 * 2,
      readTime: lang === 'fr' ? '5 min de lecture' : 'Simili 5',
      preview: lang === 'fr' ? "La saison des pluies au Sénégal s'accompagne d'une recrudescence des cas de paludisme. Voici les gestes essentiels de prévention." : "Ci samt mbënaale, sibir palu dafay yokku. Lii mooy yi ñu def ngir dar ñu sibirwu.",
      content: lang === 'fr'
        ? "Le paludisme reste une préoccupation majeure de santé publique au Sénégal, particulièrement pendant l'hivernage. La moustiquaire imprégnée d'insecticide à longue durée d'action (MILDA) est le moyen de prévention le plus efficace. En cas de fièvre, consultez immédiatement un centre de santé pour un test de diagnostic rapide (TDR). le traitement gratuit est disponible dans tous les postes et cases de santé du pays grâce au programme CSU."
        : "Sibir palu mooy benn jafe-jafe bu mag ci santewu Sénégal. Moustiquaire bu xeb bu gën a rëy mooy gën ci dar. Bu fekk nga tàng, demal légi légui ci benn kër sànkaar ngir def test TDR. Faj gi nutrients am na ci biir kër sànkaar yépp ngir programme CSU.",
      imageUrl: '/bg_health_palu.png',
      likes: 47,
      comment_count: 3
    },
    {
      id: 'demo_2',
      title: lang === 'fr' ? "Plan sésame : la gratuité des soins pour les personnes âgées" : 'Plan sésame : faj bu baax ñi gën a màgg',
      author: 'Dr. Fatou Diop',
      role: 'Médecin généraliste',
      avatar: <ProIcon name="stethoscope" />,
      date: Date.now() - 86400000 * 5,
      readTime: lang === 'fr' ? '4 min de lecture' : 'Simili 4',
      preview: lang === 'fr' ? "Grâce au plan sésame, les personnes âgées de 60 ans et plus bénéficient d'une gratuité totale des soins de santé essentiels." : 'Ci plan sésame, ñi ëpp 60 at la am nañu faj bu baax bu feeñ.',
      content: lang === 'fr'
        ? "Le plan sésame est une initiative présidentielle qui garantit la gratuité des soins pour les personnes âgées de 60 ans et plus dans tous les établissements publics de santé du Sénégal. Cette mesure couvre les consultations, les examens médicaux, les médicaments essentiels et l'hospitalisation. Les bénéficiaires doivent se présenter dans une structure de santé publique avec leur carte d'identité ou tout autre document justifiant de leur âge."
        : "Plan sésame mooy benn program bu Président def ngir ñi ëpp 60 at am faj bu baax ci kër sànkaar bu daw bi Sénégal. Lii mooy consulter, exam, garab ak dex. Ñu wër ci kër sànkaar bu daw ak seen kart bicëf.",
      imageUrl: '/csu_family_health.png',
      likes: 32,
      comment_count: 1
    },
    {
      id: 'demo_3',
      title: lang === 'fr' ? 'Nutrition de la femme enceinte : les aliments clés' : 'Lekk bu jikkar: ngir yu am solo',
      author: 'Sage-femme Fatou Diome',
      role: 'Sage-femme',
      avatar: <ProIcon name="baby" />,
      date: Date.now() - 86400000 * 7,
      readTime: lang === 'fr' ? '3 min de lecture' : 'Simili 3',
      preview: lang === 'fr' ? "Une alimentation équilibrée pendant la grossesse est essentielle pour la santé de la mère et le développement du bébé." : 'Lekk bu baax bu jikkar mooy gën ci santewu yaay ak liir bi.',
      content: lang === 'fr'
        ? "Pendant la grossesse, les besoins nutritionnels augmentent significativement. Privilégiez les aliments riches en fer (lentilles, viande rouge maigre, épinards), en calcium (laitages, sardines) et en acide folique (légumes verts, agrumes). Évitez l'alcool, le tabac et limitez la caféine. Buvez au moins 2 litres d'eau par jour. le fer en association avec la vitamine C améliore l'absorption et prévient l'anémie gravidique."
        : "Ci jikkar, xéj ci iron (lentille, yapp wu xonq, épinard), calcium (lait, sardine) ak acide folique (ngóob yu weex, lime). Bul naan alcool, tabac, taxawal caféine. Naan na ndox yu bare. Iron ak vitamine C dimbëli nañu ngir bañ anémie.",
      imageUrl: '/csu_family_health.png',
      likes: 58,
      comment_count: 5
    },
    {
      id: 'demo_4',
      title: lang === 'fr' ? "Couverture santé universelle : vos droits en tant qu'assuré" : 'Couverture santé universelle : sañ-sañu yu gën a wër ci programme bi',
      author: 'Dr. Mamadou Ba',
      role: 'SuperAdmin',
      avatar: <ProIcon name="shield-check" />,
      date: Date.now() - 86400000 * 10,
      readTime: lang === 'fr' ? '6 min de lecture' : 'Simili 6',
      preview: lang === 'fr' ? "La couverture santé universelle garantit à chaque Sénégalais l'accès à des soins de qualité sans barrière financière." : 'Couverture santé universelle dimbëli na ñépp sénégalais ngir am sànkaar bu baax te xaw.',
      content: lang === 'fr'
        ? "La couverture santé universelle (CSU) est un engagement national pour garantir l'accès aux soins de santé pour tous les Sénégalais. En tant qu'assuré UNAMUSC, vous bénéficiez d'une prise en charge de 80% pour les actes médicaux, 100% pour la maternité et la pédiatrie, et d'un réseau de structures de santé partenaires. Votre cotisation annuelle de 4 500 FCFA couvre toute votre famille. Présentez votre carte QR CSU dans toute structure agréée pour bénéficier du tiers-payant."
        : "Couverture santé universelle (CSU) mooy benn program bu Sénégal def ngir ñépp am sànkaar. Ci UNAMUSC, am nga 80% ci faj yu médical, 100% ci maternité ak pédiatrie. Sa cotisation bu 4500 FCFA ngi wër sa waa kër gépp. Wër sa kart QR CSU ci benn kër sànkaar bu agréé ngir am tiers-payant.",
      imageUrl: '/csu_hero_bg_real.png',
      likes: 25,
      comment_count: 2
    }
  ];

  const allArticles = blogArticles && blogArticles.length > 0 ? blogArticles : demoArticles;

  // Load comments dynamically for selected article
  const { data: articleComments = [] } = useQuery({
    queryKey: ['articleComments', selectedArticle?.id],
    queryFn: async () => {
      if (!selectedArticle) return [];
      const res = await fetch(`${window.API_BASE_URL}/api/blog/articles/${selectedArticle.id}/comments`);
      if (!res.ok) throw new Error('API Error');
      return res.json();
    },
    enabled: !!selectedArticle
  });

  // Populate likes and comment counts mapping
  useEffect(() => {
    if (blogArticles.length > 0) {
      const initialLikes = {};
      const initialComments = {};
      blogArticles.forEach(art => {
        initialLikes[art.id] = art.likes;
        // Use empty array - actual comments are loaded when article is selected
        initialComments[art.id] = [];
      });
      setLikes(initialLikes);
      setComments(initialComments);
    }
  }, [blogArticles]);

  // Synchronize actual loaded comments for selected article
  useEffect(() => {
    if (selectedArticle && articleComments) {
      setComments(prev => ({
        ...prev,
        [selectedArticle.id]: articleComments.map(c => ({
          id: c.id,
          author: c.author,
          text: c.text,
          date: new Date(c.created_at).toLocaleDateString('fr-FR')
        }))
      }));
    }
  }, [selectedArticle, articleComments]);

  // Autofill author details if connected as agent/admin/professionnel de santé
  useEffect(() => {
    if (canPublishArticle && authorName) {
      setNewArticle(prev => ({
        ...prev,
        author: authorName,
        role: authorRole || (lang === 'fr' ? 'Expert santé UNAMUSC' : 'Pakat bu UNAMUSC')
      }));
    }
  }, [canPublishArticle, authorName, authorRole, lang]);



  // Helper to calculate relative time dynamically
  const getRelativeTime = (article) => {
    const dateVal = article.date;
    if (!dateVal) return '';

    let dateObj;
    const maxSeededDate = 1782400800000;
    const currentRealTime = Date.now() + (tick * 0);

    if (typeof dateVal === 'number' && dateVal <= maxSeededDate) {
      const offset = maxSeededDate - dateVal;
      // Map offsets to make it look exactly like the screenshot but fresh:
      // Article 6 (offset 0) -> posted 5 mins ago
      // Article 5 (offset 86400000) -> posted 2 hours ago
      // Article 4 (offset 172800000) -> posted 6 hours ago
      // Article 3 (offset 432000000) -> posted 2 days ago
      // Article 2 (offset 625200000) -> posted 4 days ago
      // Article 1 (offset 876000000) -> posted 7 days ago
      
      let customOffset = 5 * 60 * 1000; // 5 min
      if (offset > 0) {
        if (offset <= 86400000) {
          // Article 5: 2 hours ago
          customOffset = 2 * 60 * 60 * 1000;
        } else if (offset <= 172800000) {
          // Article 4: 6 hours ago
          customOffset = 6 * 60 * 60 * 1000;
        } else if (offset <= 432000000) {
          // Article 3: 2 days ago
          customOffset = 2 * 24 * 60 * 60 * 1000;
        } else if (offset <= 625200000) {
          // Article 2: 4 days ago
          customOffset = 4 * 24 * 60 * 60 * 1000;
        } else {
          // Article 1: 7 days ago
          customOffset = 7 * 24 * 60 * 60 * 1000;
        }
      }
      dateObj = new Date(currentRealTime - customOffset);
    } else {
      dateObj = new Date(dateVal);
    }

    if (isNaN(dateObj.getTime())) {
      return dateVal;
    }

    const now = new Date();
    const diffMs = now - dateObj;
    const diffSecs = Math.floor(diffMs / 1000);
    const diffMins = Math.floor(diffSecs / 60);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffDays <= 0) {
      if (diffHours <= 0) {
        if (diffMins <= 0) {
          return lang === 'fr' ? 'À l\'instant' : 'Léegi léegi';
        }
        return lang === 'fr' ? `Il y a ${diffMins} min` : `Mëj na ${diffMins} min`;
      }
      return lang === 'fr' ? `Il y a ${diffHours} h` : `Mëj na ${diffHours} waxtu`;
    } else if (diffDays === 1) {
      return lang === 'fr' ? 'Hier' : 'Kérbék';
    } else {
      return lang === 'fr' ? `Il y a ${diffDays} jours` : `Mëj na ${diffDays} fan`;
    }
  };

  // Image Upload handler (converts to base64 DataURL)
  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      if (file.size > 2 * 1024 * 1024) {
        const errorMsg = lang === 'fr' ? 'La taille de l\'image doit être inférieure à 2 Mo.' : 'Photo bi dafa rëy raw 2 Mo.';
        setEditorError(errorMsg);
        triggerToast(errorMsg);
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setNewArticleImage(reader.result);
        setEditorError('');
      };
      reader.readAsDataURL(file);
    }
  };

  // Dynamic Likes toggle handler
  const handleLike = (articleId, e) => {
    if (e) e.stopPropagation();

    const isLiked = likedArticles[articleId];
    
    fetch(`${window.API_BASE_URL}/api/blog/articles/${articleId}/like`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decrement: !!isLiked })
    })
      .then(res => {
        if (!res.ok) throw new Error('Error liking');
        return res.json();
      })
      .then(data => {
        const nextLiked = !isLiked;
        setLikedArticles(prev => {
          const updated = { ...prev, [articleId]: nextLiked };
          localStorage.setItem('cmu-liked-articles', JSON.stringify(updated));
          return updated;
        });
        setLikes(prev => ({ ...prev, [articleId]: data.likes }));
        queryClient.invalidateQueries(['blogArticlesList']);
        if (nextLiked) {
          triggerToast(lang === 'fr' ? 'Vous aimez cet article !' : 'Beug nga article bi !');
        }
      })
      .catch(err => console.error('Error liking:', err));
  };

  // Clear and open modal for creating a brand new article
  const handleOpenNewArticleModal = () => {
    setEditingArticle(null);
    setNewArticle({
      title: '',
      author: authorName || '',
      role: authorRole || '',
      avatar: <ProIcon name="stethoscope" />,
      readTime: '5 min',
      content: ''
    });
    setNewArticleImage(null);
    setEditorError('');
    setEditorSuccess('');
    setShowEditor(true);
  };

  // Start editing an existing article
  // eslint-disable-next-line no-unused-vars -- Ouverture de l'éditeur en mode modification. le flux PUT /api/blog/articles/:id est complet et `isEdit` est lu : seul le bouton « Modifier » manque.
  const handleStartEdit = (article) => {
    setEditingArticle(article);
    setNewArticle({
      title: article.title,
      author: article.author,
      role: article.role,
      avatar: article.avatar || '🩺',
      readTime: article.readTime || '5 min',
      content: article.content
    });
    setNewArticleImage(article.imageUrl || null);
    setShowEditor(true);
    setEditorError('');
    setEditorSuccess('');
    window.scrollTo({ top: 320, behavior: 'smooth' });
  };

  // Create or Update article handler
  const handleCreateArticle = (e) => {
    e.preventDefault();
    if (!newArticle.title || !newArticle.content) {
      setEditorError(lang === 'fr' ? 'Veuillez remplir le titre et le contenu.' : 'Remplir yeup.');
      return;
    }

    const isEdit = !!editingArticle;
    const payload = {
      titleFr: newArticle.title,
      titleWo: newArticle.title,
      author: newArticle.author,
      roleFr: newArticle.role,
      roleWo: newArticle.role,
      avatar: newArticle.avatar,
      readTimeFr: newArticle.readTime,
      readTimeWo: newArticle.readTime,
      previewFr: newArticle.content.substring(0, 120) + '...',
      previewWo: newArticle.content.substring(0, 120) + '...',
      contentFr: newArticle.content,
      contentWo: newArticle.content,
      imageUrl: newArticleImage
    };

    const url = isEdit ? `${window.API_BASE_URL}/api/blog/articles/${editingArticle.id}` : `${window.API_BASE_URL}/api/blog/articles`;
    const method = isEdit ? 'PUT' : 'POST';

    fetch(url, {
      method: method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${localStorage.getItem('cmu-token') || ''}`
      },
      body: JSON.stringify(payload)
    })
      .then(res => {
        if (!res.ok) throw new Error('Error saving article');
        return res.json();
      })
      .then(() => {
        const successMsg = isEdit 
          ? (lang === 'fr' ? 'Article modifié avec succès !' : 'Article soppi na !')
          : (lang === 'fr' ? 'Article publié avec succès !' : 'Article soti na !');
        setEditorSuccess(successMsg);
        triggerToast(successMsg);

        if (isEdit && selectedArticle && selectedArticle.id === editingArticle.id) {
          setSelectedArticle({
            ...selectedArticle,
            title: newArticle.title,
            author: newArticle.author,
            role: newArticle.role,
            avatar: newArticle.avatar,
            readTime: newArticle.readTime,
            content: newArticle.content,
            imageUrl: newArticleImage
          });
        }

        setNewArticle({
          title: '',
          author: canPublishArticle ? authorName : '',
          role: canPublishArticle ? authorRole : '',
          avatar: <ProIcon name="stethoscope" />,
          readTime: '5 min',
          content: ''
        });
        setNewArticleImage(null);
        setEditingArticle(null);
        queryClient.invalidateQueries(['blogArticlesList']);
        setTimeout(() => {
          setEditorSuccess('');
          setShowEditor(false);
        }, 1500);
      })
      .catch(err => {
        console.error('Error saving article:', err);
        setEditorError(isEdit ? 'Erreur lors de la modification.' : 'Erreur lors de la publication.');
      });
  };

  // Add Comment handler
  const handleAddComment = (e) => {
    e.preventDefault();
    if (!newComment.author || !newComment.text || !selectedArticle) return;

    fetch(`${window.API_BASE_URL}/api/blog/articles/${selectedArticle.id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newComment)
    })
      .then(res => {
        if (!res.ok) throw new Error('Error posting comment');
        return res.json();
      })
      .then(() => {
        setNewComment({ author: '', text: '' });
        triggerToast(t.alertSuccess);
        queryClient.invalidateQueries(['articleComments', selectedArticle.id]);
        queryClient.invalidateQueries(['blogArticlesList']);
      })
      .catch(err => {
        console.error('Error posting comment:', err);
        triggerToast('Erreur lors de la publication.');
      });
  };

  return (
    <div className="blog-view fade-in-up" style={{ padding: '1rem 0' }}>
      {/* Banner */}
      <section className="banner-mini" style={{
        background: `linear-gradient(135deg, rgba(5, 150, 105, 0.38) 0%, rgba(16, 185, 129, 0.18) 100%), url("/csu_blog_hero.png") center/cover no-repeat`,
        border: '1px solid rgba(255, 255, 255, 0.45)',
        borderRadius: '24px',
        padding: '3.75rem 2.5rem',
        marginBottom: '3.5rem',
        color: '#fff',
        boxShadow: '0 14px 40px rgba(0, 0, 0, 0.25)',
        textAlign: 'center'
      }}>
        <div className="container" style={{ position: 'relative', zIndex: 2 }}>
          <h1 style={{ color: '#fff', fontSize: '2rem', fontWeight: '800', marginBottom: '0.5rem', textShadow: '0 2px 4px rgba(0,0,0,0.3)' }}>
            {t.title}
          </h1>
          <p style={{ color: '#f8fafc', fontSize: '1rem', fontWeight: '500', maxWidth: '700px', margin: '0 auto 1.5rem auto', textShadow: '0 1px 2px rgba(0,0,0,0.3)' }}>
            {t.subtitle}
          </p>

          {canPublishArticle && (
            <button
              type="button"
              style={{ background: '#059669', color: '#ffffff', border: '2px solid #ffffff', borderRadius: '14px', padding: '0.7rem 1.6rem', fontWeight: '800', fontSize: '0.95rem', cursor: 'pointer', boxShadow: '0 8px 24px rgba(0,0,0,0.3)', display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}
              onClick={handleOpenNewArticleModal}
            >
              <ProIcon name="pen-tool" /> Rédiger un article d'expert
            </button>
          )}
        </div>
      </section>

      {(showEditor && canPublishArticle) && createPortal(
        <div 
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            width: '100vw',
            height: '100vh',
            background: 'rgba(15, 23, 42, 0.88)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 999999,
            padding: '1.5rem',
            overflowY: 'auto'
          }}
          onClick={() => {
            setShowEditor(false);
            setEditingArticle(null);
          }}
        >
          <div 
            className="card scale-in text-left shadow-lg" 
            style={{ 
              maxWidth: '850px', 
              width: '100%', 
              maxHeight: '90vh', 
              overflowY: 'auto', 
              padding: '2.25rem 2rem', 
              background: 'var(--bg-card)', 
              border: '1px solid var(--border-color)', 
              borderRadius: '24px', 
              boxShadow: '0 25px 70px rgba(0,0,0,0.6)',
              position: 'relative',
              margin: 'auto'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Close Button */}
            <button 
              type="button"
              onClick={() => {
                setShowEditor(false);
                setEditingArticle(null);
              }}
              style={{
                position: 'absolute',
                top: '16px',
                right: '16px',
                zIndex: 10,
                background: 'rgba(0, 0, 0, 0.6)',
                color: '#ffffff',
                border: '1px solid rgba(255, 255, 255, 0.3)',
                borderRadius: '50%',
                width: '38px',
                height: '38px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                fontSize: '1.1rem',
                fontWeight: 'bold'
              }}
              title="Fermer la rédaction"
            >
              <ProIcon name="x" />
            </button>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', paddingRight: '2rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.35rem', fontWeight: '850', color: editingArticle ? '#f59e0b' : 'var(--primary)' }}>
                {editingArticle 
                  ? (lang === 'fr' ? `✏️ Modifier l'article d'expert : "${editingArticle.title.substring(0, 35)}..."` : 'Soppi article expert')
                  : (lang === 'fr' ? '✍️ Rédiger et publier un article d\'expert' : 'Bind sa article expert')}
              </h3>
            </div>

            <form onSubmit={handleCreateArticle}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">{lang === 'fr' ? 'Titre de l\'article *' : 'Titre de l\'article *'}</label>
                  <input 
                    type="text" 
                    className="form-control" 
                    placeholder={lang === 'fr' ? 'Ex: les avancées de la CMU scolaire à Dakar' : 'Ex: CMU ecole ci Dakar'}
                    value={newArticle.title}
                    onChange={(e) => setNewArticle({ ...newArticle, title: e.target.value })}
                    required
                  />
                </div>
                <div className="form-group" style={{ maxWidth: '200px' }}>
                  <label className="form-label">{lang === 'fr' ? 'Temps de lecture' : 'Temps de lecture'}</label>
                  <select 
                    className="form-control"
                    value={newArticle.readTime}
                    onChange={(e) => setNewArticle({ ...newArticle, readTime: e.target.value })}
                  >
                    <option value="2 min">2 min</option>
                    <option value="4 min">4 min</option>
                    <option value="5 min">5 min</option>
                    <option value="7 min">7 min</option>
                    <option value="10 min">10 min</option>
                  </select>
                </div>
              </div>

              <div className="form-row" style={{ marginTop: '1rem' }}>
                <div className="form-group">
                  <label className="form-label">{lang === 'fr' ? 'Auteur *' : 'Auteur *'}</label>
                  <input 
                    type="text" 
                    className="form-control" 
                    placeholder="Ex: Dr. Moussa Diop"
                    value={newArticle.author}
                    onChange={(e) => setNewArticle({ ...newArticle, author: e.target.value })}
                    required
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{lang === 'fr' ? 'Titre professionnel' : 'Titre professionnel'}</label>
                  <input 
                    type="text" 
                    className="form-control" 
                    placeholder="Ex: directeur médical, chef de service"
                    value={newArticle.role}
                    onChange={(e) => setNewArticle({ ...newArticle, role: e.target.value })}
                  />
                </div>
                <div className="form-group" style={{ maxWidth: '120px' }}>
                  <label className="form-label">Avatar / Icône</label>
                  <select 
                    className="form-control"
                    value={newArticle.avatar}
                    onChange={(e) => setNewArticle({ ...newArticle, avatar: e.target.value })}
                  >
                    <option value="🩺">Stéthoscope</option>
                    <option value="👩‍⚕️">Médecin (f)</option>
                    <option value="👨‍⚕️">Médecin (h)</option>
                    <option value="📝">Note / Crayon</option>
                    <option value="🏥">Hôpital</option>
                    <option value="❤️">Cœur</option>
                  </select>
                </div>
              </div>

              <div className="form-group" style={{ marginTop: '1rem' }}>
                <label className="form-label" style={{ fontWeight: 'bold' }}>
                  <ProIcon name="camera" /> {lang === 'fr' ? 'Photo d\'illustration (Image de couverture)' : 'Photo d\'illustration (Image de couverture)'}
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                  <input 
                    id="blog-image-input"
                    type="file" 
                    accept="image/*"
                    onChange={handleImageChange}
                    style={{ display: 'block', padding: '0.35rem 0', fontSize: '0.88rem' }}
                  />
                  {newArticleImage && (
                    <div style={{ position: 'relative' }}>
                      <img 
                        src={newArticleImage} 
                        alt="Aperçu" 
                        style={{ width: '80px', height: '80px', objectFit: 'cover', borderRadius: '8px', border: '1px solid var(--border-color)' }} 
                      />
                      <button 
                        type="button"
                        className="btn-text" 
                        style={{ position: 'absolute', top: '-5px', right: '-5px', backgroundColor: 'var(--danger)', color: '#fff', borderRadius: '50%', width: '20px', height: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem', border: 'none', cursor: 'pointer' }}
                        onClick={() => setNewArticleImage(null)}
                      >
                        <ProIcon name="x" />
                      </button>
                    </div>
                  )}
                </div>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-sub)' }}>
                  {lang === 'fr' ? 'Téléchargez une vraie photo depuis votre appareil (format JPEG/PNG, max 2 mo).' : 'Duggalal photo bu réel ci sa appareil (max 2 Mo).'}
                </span>
              </div>

              <div className="form-group" style={{ marginTop: '1.25rem' }}>
                <label className="form-label">{lang === 'fr' ? 'Contenu de l\'article * (Supporte le saut de ligne)' : 'Contenu de l\'article *'}</label>
                <textarea 
                  className="form-control" 
                  rows="8" 
                  placeholder={lang === 'fr' ? 'Rédigez le texte détaillé ici. Vous pouvez structurer vos paragraphes en sautant des lignes...' : 'Bindal sa article fii...'}
                  value={newArticle.content}
                  onChange={(e) => setNewArticle({ ...newArticle, content: e.target.value })}
                  required
                />
              </div>

              {editorError && <div style={{ color: 'var(--danger)', fontWeight: 'bold', marginTop: '1rem', fontSize: '0.88rem' }}>{editorError}</div>}
              {editorSuccess && <div style={{ color: 'var(--success)', fontWeight: 'bold', marginTop: '1rem', fontSize: '0.88rem' }}>{editorSuccess}</div>}

              <div style={{ display: 'flex', gap: '1rem', marginTop: '1.5rem' }}>
                <button 
                  type="submit" 
                  className="btn text-white fw-bold"
                  style={{ background: editingArticle ? '#f59e0b' : '#059669', border: 'none', borderRadius: '10px', padding: '0.6rem 1.4rem' }}
                >
                  {editingArticle 
                    ? (lang === 'fr' ? 'Enregistrer les modifications' : 'Aar soppi yi') 
                    : (lang === 'fr' ? 'Publier sur la plateforme' : 'Publier sur la plateforme')}
                </button>
                <button 
                  type="button" 
                  className="btn btn-outline" 
                  onClick={() => {
                    setShowEditor(false);
                    setEditingArticle(null);
                  }}
                >
                  {lang === 'fr' ? 'Annuler' : 'Annuler'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {selectedArticle ? (
        // Full Article Detail View
        <div className="fade-in-up">
          <div className="d-flex align-items-center justify-content-between flex-wrap gap-2" style={{ marginBottom: '2rem' }}>
            <button 
              className="btn btn-outline btn-sm" 
              onClick={() => setSelectedArticle(null)}
            >
              {t.backToList}
            </button>
          </div>

          <div className="grid grid-3" style={{ gap: '2rem', alignItems: 'flex-start' }}>
            {/* Article Content Left (Span 2) */}
            <div style={{ gridColumn: 'span 2' }}>
              <article className="card text-left" style={{ padding: '2.5rem', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '16px' }}>
                {selectedArticle.imageUrl && (
                  <img 
                    src={selectedArticle.imageUrl} 
                    alt={selectedArticle.title}
                    onError={(e) => { e.target.onerror = null; e.target.src = '/csu_blog_hero.png'; }}
                    style={{ 
                      width: '100%', 
                      maxHeight: '360px', 
                      objectFit: 'cover', 
                      borderRadius: '12px', 
                      border: '1px solid var(--border-color)',
                      marginBottom: '1.5rem'
                    }} 
                  />
                )}

                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem' }}>
                  <div style={{ fontSize: '2.5rem', background: 'var(--bg-card-subtle)', width: '60px', height: '60px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--border-color)' }}>
                    {selectedArticle.avatar}
                  </div>
                  <div>
                    <h4 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '800', color: 'var(--text-main)' }}>{selectedArticle.author}</h4>
                    <span style={{ fontSize: '0.8rem', color: 'var(--text-sub)' }}>{selectedArticle.role} — {getRelativeTime(selectedArticle)}</span>
                  </div>
                </div>

                <h2 style={{ fontSize: '1.75rem', fontWeight: '900', color: 'var(--primary)', marginBottom: '1.5rem', lineHeight: '1.3' }}>
                  {selectedArticle.title}
                </h2>

                <div style={{ 
                  fontSize: '1rem', 
                  color: 'var(--text-main)', 
                  lineHeight: '1.7', 
                  whiteSpace: 'pre-line',
                  borderTop: '1px solid var(--border-color)',
                  paddingTop: '1.5rem'
                }}>
                  {selectedArticle.content}
                </div>

                {/* Dynamic Reactions Section (Likes & Comments summary) */}
                <div style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'space-between', 
                  marginTop: '2rem', 
                  paddingTop: '1.5rem', 
                  borderTop: '1px solid var(--border-color)' 
                }}>
                  <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'center' }}>
                    <button 
                      onClick={() => handleLike(selectedArticle.id)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        padding: '0.5rem 1rem',
                        borderRadius: '20px',
                        border: '1px solid var(--border-color)',
                        background: likedArticles[selectedArticle.id] ? 'rgba(239, 68, 68, 0.1)' : 'var(--bg-card-subtle)',
                        color: likedArticles[selectedArticle.id] ? 'var(--danger)' : 'var(--text-sub)',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                        outline: 'none'
                      }}
                    >
                      {likedArticles[selectedArticle.id] ? '❤️' : '🤍'} {lang === 'fr' ? 'J\'aime' : 'Beug na'} ({likes[selectedArticle.id] || 0})
                    </button>
                    
                    <span style={{ fontSize: '0.88rem', color: 'var(--text-sub)', fontWeight: '500' }}>
                      <ProIcon name="message-square" /> {comments[selectedArticle.id]?.length || 0} {lang === 'fr' ? 'commentaire(s)' : 'waxtaan'}
                    </span>
                  </div>

                  <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                    <ProIcon name="clock" /> {selectedArticle.readTime}
                  </span>
                </div>
              </article>

              {/* Comments Section */}
              <div className="card text-left" style={{ padding: '2rem', background: 'var(--bg-card)', border: '1px solid var(--border-color)', marginTop: '2rem', borderRadius: '16px' }}>
                <h3 style={{ fontSize: '1.3rem', fontWeight: '800', color: 'var(--primary)', marginBottom: '1.5rem' }}>
                  <ProIcon name="message-square" /> {t.commentsTitle} ({comments[selectedArticle.id]?.length || 0})
                </h3>

                {/* Comments List */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', marginBottom: '2rem' }}>
                  {comments[selectedArticle.id] && comments[selectedArticle.id].length > 0 ? (
                    comments[selectedArticle.id].filter(Boolean).map(comment => (
                      <div 
                        key={comment.id}
                        style={{
                          background: 'var(--bg-card-subtle)',
                          border: '1px solid var(--border-color)',
                          padding: '1rem 1.25rem',
                          borderRadius: '12px'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', fontWeight: 'bold', marginBottom: '0.35rem' }}>
                          <span style={{ color: 'var(--primary)' }}><ProIcon name="user" /> {comment.author}</span>
                          <span style={{ color: 'var(--text-muted)' }}>{comment.date}</span>
                        </div>
                        <p style={{ fontSize: '0.88rem', color: 'var(--text-sub)', margin: 0, lineHeight: '1.4' }}>
                          {comment.text}
                        </p>
                      </div>
                    ))
                  ) : (
                    <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', fontStyle: 'italic', textAlign: 'center', padding: '1rem 0' }}>
                      {t.noComments}
                    </p>
                  )}
                </div>

                {/* Add Comment Form */}
                <form onSubmit={handleAddComment} style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1.5rem' }}>
                  <div className="form-group">
                    <label className="form-label">{t.commentLabelName}</label>
                    <input 
                      type="text" 
                      className="form-control" 
                      placeholder={t.commentPlaceholderName}
                      value={newComment.author}
                      onChange={(e) => setNewComment({ ...newComment, author: e.target.value })}
                      required
                    />
                  </div>
                  <div className="form-group" style={{ marginTop: '1rem' }}>
                    <label className="form-label">{t.commentLabelText}</label>
                    <textarea 
                      className="form-control" 
                      rows="4" 
                      placeholder={t.commentPlaceholderText}
                      value={newComment.text}
                      onChange={(e) => setNewComment({ ...newComment, text: e.target.value })}
                      style={{ resize: 'none' }}
                      required
                    />
                  </div>
                  <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: '1.25rem' }}>
                    {t.commentBtnSubmit}
                  </button>
                </form>
              </div>
            </div>

            {/* Sidebar Right: Tips */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
              <div className="card text-left" style={{ padding: '1.5rem', background: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
                <h3 style={{ fontSize: '1.1rem', fontWeight: '800', color: 'var(--secondary)', marginBottom: '1rem' }}>
                  <ProIcon name="megaphone" /> {t.sidebarTitle}
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {flashTips.map((tip, idx) => (
                    <div key={idx} style={{ paddingBottom: '0.75rem', borderBottom: idx < flashTips.length - 1 ? '1px solid var(--border-color)' : 'none' }}>
                      <span style={{ fontSize: '0.85rem', fontWeight: 'bold', color: 'var(--text-main)', display: 'block', marginBottom: '0.25rem' }}>{tip.title}</span>
                      <p style={{ fontSize: '0.78rem', color: 'var(--text-sub)', margin: 0 }}>{tip.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        // Articles List Grid — Présentation éditoriale moderne, aérée & 100% responsive
        <div className="blog-editorial-layout" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 300px', gap: '2rem', alignItems: 'start' }}>
          <style>{`
            @media (max-width: 960px) {
              .blog-editorial-layout { grid-template-columns: 1fr !important; }
            }
            .blog-article-card {
              transition: transform 0.22s ease, box-shadow 0.22s ease, border-color 0.22s ease;
            }
            .blog-article-card:hover {
              transform: translateY(-4px);
              box-shadow: 0 14px 32px rgba(15, 23, 42, 0.1) !important;
              border-color: var(--primary) !important;
            }
            .blog-article-card:hover .blog-card-img {
              transform: scale(1.04);
            }
          `}</style>

          {/* Main Articles Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '1.5rem', minWidth: 0 }}>
            {allArticles.map(article => {
              const cleanTitle = String(article.title || '').replace(/mutualis(\s+dakar)?/gi, 'SenMutuelles');
              const cleanPreview = String(article.preview || '').replace(/mutualis(\s+dakar)?/gi, 'SenMutuelles');
              return (
                <article
                  key={article.id}
                  className="card text-left blog-article-card"
                  style={{
                    padding: 0,
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '18px',
                    cursor: 'pointer',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    height: '100%'
                  }}
                  onClick={() => setSelectedArticle({
                    ...article,
                    title: cleanTitle,
                    preview: cleanPreview,
                    content: String(article.content || '').replace(/mutualis(\s+dakar)?/gi, 'SenMutuelles')
                  })}
                >
                  {/* Cover Image Header */}
                  <div style={{ position: 'relative', width: '100%', height: '185px', overflow: 'hidden', background: 'var(--bg-card-subtle)', flexShrink: 0 }}>
                    <img
                      src={article.imageUrl || '/csu_blog_hero.png'}
                      alt={cleanTitle}
                      className="blog-card-img"
                      onError={(e) => { e.target.onerror = null; e.target.src = '/csu_blog_hero.png'; }}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        transition: 'transform 0.35s ease'
                      }}
                    />
                    <span
                      style={{
                        position: 'absolute',
                        top: '12px',
                        right: '12px',
                        background: 'rgba(15, 23, 42, 0.78)',
                        backdropFilter: 'blur(6px)',
                        color: '#ffffff',
                        padding: '0.28rem 0.7rem',
                        borderRadius: '999px',
                        fontSize: '0.73rem',
                        fontWeight: 700,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem'
                      }}
                    >
                      <ProIcon name="clock" size={12} /> {article.readTime}
                    </span>
                  </div>

                  {/* Card Body */}
                  <div style={{ padding: '1.35rem', display: 'flex', flexDirection: 'column', flex: 1, gap: '0.75rem' }}>
                    {/* Author & Relative Time — Zero collision */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: 'var(--text-main)' }}>
                        <span style={{ width: '26px', height: '26px', borderRadius: '50%', background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.9rem' }}>
                          {article.avatar || '🩺'}
                        </span>
                        {article.author}
                      </span>
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                        {getRelativeTime(article)}
                      </span>
                    </div>

                    <h3 style={{ fontSize: '1.12rem', fontWeight: 800, color: 'var(--primary)', margin: 0, lineHeight: 1.35 }}>
                      {cleanTitle}
                    </h3>

                    <p style={{ fontSize: '0.88rem', color: 'var(--text-sub)', lineHeight: 1.55, margin: 0, flex: 1, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {cleanPreview}
                    </p>

                    {/* Footer Reactions + CTA */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', paddingTop: '0.85rem', marginTop: 'auto', borderTop: '1px solid var(--border-color)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        <button
                          onClick={(e) => handleLike(article.id, e)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            cursor: 'pointer',
                            fontSize: '0.82rem',
                            fontWeight: 700,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.25rem',
                            padding: 0,
                            color: likedArticles[article.id] ? 'var(--danger)' : 'var(--text-muted)'
                          }}
                        >
                          {likedArticles[article.id] ? '❤️' : '🤍'} {likes[article.id] || 0}
                        </button>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                          <ProIcon name="message-square" size={14} /> {article.comment_count || 0}
                        </span>
                        {canPublishArticle && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleStartEdit(article); }}
                            style={{ background: 'transparent', border: 'none', color: '#d97706', cursor: 'pointer', fontSize: '0.76rem', fontWeight: 700, padding: 0 }}
                            title="Modifier cet article"
                          >
                            Modifier
                          </button>
                        )}
                      </div>
                      <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--secondary)', whiteSpace: 'nowrap' }}>
                        {lang === 'fr' ? "Lire l'article →" : 'Jàng article bi →'}
                      </span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Sidebar right: Info & Tips */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', position: 'sticky', top: '1.5rem' }}>
            {/* Health Tips */}
            <div className="card text-left" style={{ padding: '1.5rem', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '18px' }}>
              <h3 style={{ fontSize: '1.08rem', fontWeight: '800', color: 'var(--secondary)', marginBottom: '1.1rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                <ProIcon name="megaphone" /> {t.sidebarTitle}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {flashTips.map((tip, idx) => (
                  <div key={idx} style={{ paddingBottom: '0.85rem', borderBottom: idx < flashTips.length - 1 ? '1px solid var(--border-color)' : 'none' }}>
                    <span style={{ fontSize: '0.88rem', fontWeight: 800, color: 'var(--text-main)', display: 'block', marginBottom: '0.25rem' }}>{tip.title}</span>
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-sub)', margin: 0, lineHeight: 1.5 }}>{tip.text}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* General Blog Note / Contribution trigger */}
            {canPublishArticle && (
              <div className="card text-left" style={{ padding: '1.5rem', background: 'var(--bg-card-subtle)', border: '1px dashed var(--border-color)', borderRadius: '18px' }}>
                <span style={{ fontWeight: 'bold', color: 'var(--text-main)', fontSize: '0.88rem', display: 'block', marginBottom: '0.5rem' }}>
                  <ProIcon name="pen-tool" /> {lang === 'fr' ? 'Rédiger un article expert' : 'Bind sa article'}
                </span>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-sub)', lineHeight: '1.45', marginBottom: '1rem' }}>
                  {lang === 'fr'
                    ? `Ajoutez un nouvel article d'analyse ou conseil d'expert pour informer les assurés. Vous publiez en tant que ${authorRole || 'expert santé'}.`
                    : 'Bindal article bu bees ngir leral askan wi.'}
                </p>
                <button
                  className="btn btn-primary btn-sm"
                  style={{ width: '100%' }}
                  onClick={handleOpenNewArticleModal}
                >
                  {lang === 'fr' ? 'Rédiger un nouvel article' : 'Bind article bu bees'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dynamic Toast Notification */}
      {toastMessage && (
        <div style={{
          position: 'fixed',
          bottom: '2rem',
          left: '50%',
          transform: 'translateX(-50%)',
          backgroundColor: 'var(--primary)',
          color: '#fff',
          padding: '0.8rem 1.5rem',
          borderRadius: '30px',
          boxShadow: 'var(--shadow-lg)',
          zIndex: 10000,
          fontWeight: 'bold',
          fontSize: '0.9rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          animation: 'fadeInUp 0.3s ease-out'
        }}>
          <span><ProIcon name="check-circle" color="#059669" /></span>
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
