// State management
const state = {
    pages: [],
    editingId: null,
    cameraStream: null,
    facingMode: 'environment',
    opencvReady: false,
    cropState: {
        originalImage: null, // Image element
        points: [], // [tl, tr, br, bl] normalized coordinates (0-1)
        isDragging: -1, // index of point being dragged
        imgWidth: 0,
        imgHeight: 0
    }
};

// DOM Elements
const videoFeed = document.getElementById('video-feed');
const captureBtn = document.getElementById('capture-btn');
const switchCameraBtn = document.getElementById('switch-camera-btn');
const captureCanvas = document.getElementById('capture-canvas');
const pagesContainer = document.getElementById('pages-container');
const pageCountSpan = document.getElementById('page-count');
const downloadPdfBtn = document.getElementById('download-pdf-btn');
const opencvStatus = document.getElementById('opencv-status');
const themeToggle = document.getElementById('theme-toggle');
const orientationToggle = document.getElementById('orientation-toggle');
const a4Guide = document.getElementById('a4-guide');

// Sections
const cameraSection = document.getElementById('camera-section');
const cropSection = document.getElementById('crop-section');
const editorSection = document.getElementById('editor-section');
const gallerySection = document.getElementById('gallery-section');

// Crop Elements
const cropImage = document.getElementById('crop-image');
const cropOverlay = document.getElementById('crop-overlay');
const confirmCropBtn = document.getElementById('confirm-crop-btn');
const cancelCropBtn = document.getElementById('cancel-crop-btn');

// Editor Elements
const editPreview = document.getElementById('edit-preview');
const brightnessRange = document.getElementById('brightness-range');
const contrastRange = document.getElementById('contrast-range');
const filterBtns = document.querySelectorAll('.filter-btn');
const autoEnhanceBtn = document.getElementById('auto-enhance-btn');
const saveEditBtn = document.getElementById('save-edit-btn');
const cancelEditBtn = document.getElementById('cancel-edit-btn');

// --- Dark Mode Logic ---
const initTheme = () => {
    const isDark = localStorage.getItem('theme') === 'dark' || 
                  (!localStorage.getItem('theme') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    
    if (isDark) {
        document.documentElement.classList.add('dark');
    } else {
        document.documentElement.classList.remove('dark');
    }
};

themeToggle.addEventListener('click', () => {
    document.documentElement.classList.toggle('dark');
    const isDark = document.documentElement.classList.contains('dark');
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
});

// Initialize theme on load
initTheme();

// --- Orientation Toggle ---
orientationToggle.addEventListener('click', () => {
    const isPortrait = a4Guide.classList.contains('portrait');
    if (isPortrait) {
        a4Guide.classList.remove('portrait');
        a4Guide.classList.add('landscape');
        orientationToggle.innerHTML = '<i class="fas fa-arrows-alt-h"></i>';
    } else {
        a4Guide.classList.remove('landscape');
        a4Guide.classList.add('portrait');
        orientationToggle.innerHTML = '<i class="fas fa-arrows-alt-v"></i>';
    }
});


// OpenCV Ready Callback
function onOpenCvReady() {
    state.opencvReady = true;
    opencvStatus.textContent = "Pronto para escanear";
    opencvStatus.classList.remove('bg-blue-700', 'text-blue-200');
    opencvStatus.classList.add('bg-green-600', 'text-white');
    console.log("OpenCV.js is ready");
}

// Initialize Camera
async function initCamera() {
    try {
        if (state.cameraStream) {
            state.cameraStream.getTracks().forEach(track => track.stop());
        }

        const constraints = {
            video: {
                facingMode: state.facingMode,
                width: { ideal: 1920 },
                height: { ideal: 1080 }
            }
        };

        state.cameraStream = await navigator.mediaDevices.getUserMedia(constraints);
        videoFeed.srcObject = state.cameraStream;
    } catch (err) {
        console.error("Error accessing camera:", err);
        alert("Erro ao acessar a câmera. Verifique as permissões.");
    }
}

// Switch Camera
switchCameraBtn.addEventListener('click', () => {
    state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
    initCamera();
});

// Capture Image
captureBtn.addEventListener('click', () => {
    if (!state.opencvReady) {
        alert("Aguarde a IA carregar...");
        return;
    }

    // Animation
    videoFeed.classList.add('flash-animation');
    setTimeout(() => videoFeed.classList.remove('flash-animation'), 300);

    // Capture to Canvas
    const context = captureCanvas.getContext('2d');
    captureCanvas.width = videoFeed.videoWidth;
    captureCanvas.height = videoFeed.videoHeight;
    context.drawImage(videoFeed, 0, 0, captureCanvas.width, captureCanvas.height);

    const dataUrl = captureCanvas.toDataURL('image/jpeg', 1.0);
    
    // Start Crop Flow
    startCropFlow(dataUrl);
});

// --- Crop Flow ---

function startCropFlow(dataUrl) {
    cameraSection.classList.add('hidden');
    gallerySection.classList.add('hidden');
    cropSection.classList.remove('hidden');
    cropSection.classList.add('flex');

    cropImage.src = dataUrl;
    cropImage.onload = () => {
        state.cropState.imgWidth = cropImage.naturalWidth;
        state.cropState.imgHeight = cropImage.naturalHeight;
        
        // Detect corners
        const points = detectDocument(cropImage);
        state.cropState.points = points;
        
        initCropOverlay();
        drawCropOverlay();
    };
}

function detectDocument(imgElement) {
    let src = cv.imread(imgElement);
    let dst = new cv.Mat();
    let ksize = new cv.Size(5, 5);

    // Preprocessing
    cv.cvtColor(src, dst, cv.COLOR_RGBA2GRAY, 0);
    cv.GaussianBlur(dst, dst, ksize, 0, 0, cv.BORDER_DEFAULT);
    cv.Canny(dst, dst, 75, 200);
    
    // Dilate to connect gaps
    let M = cv.Mat.ones(3, 3, cv.CV_8U);
    cv.dilate(dst, dst, M);

    // Find Contours
    let contours = new cv.MatVector();
    let hierarchy = new cv.Mat();
    cv.findContours(dst, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    let maxArea = 0;
    let maxContourIndex = -1;

    for (let i = 0; i < contours.size(); ++i) {
        let cnt = contours.get(i);
        let area = cv.contourArea(cnt);
        if (area > maxArea) {
            maxArea = area;
            maxContourIndex = i;
        }
    }

    let points = [];
    let found = false;

    if (maxContourIndex !== -1) {
        let cnt = contours.get(maxContourIndex);
        let peri = cv.arcLength(cnt, true);
        let approx = new cv.Mat();
        
        // Approx polygon
        cv.approxPolyDP(cnt, approx, 0.02 * peri, true);

        if (approx.rows === 4) {
            found = true;
            // Extract points
            let pArray = [];
            for(let i=0; i<4; i++) {
                pArray.push({
                    x: approx.data32S[i*2],
                    y: approx.data32S[i*2+1]
                });
            }
            points = sortPoints(pArray);
            approx.delete();
        }
    }

    // Cleanup
    src.delete();
    dst.delete();
    M.delete();
    contours.delete();
    hierarchy.delete();

    // Default to full image if not found
    if (!found) {
        const w = state.cropState.imgWidth;
        const h = state.cropState.imgHeight;
        points = [
            {x: 0, y: 0}, // TL
            {x: w, y: 0}, // TR
            {x: w, y: h}, // BR
            {x: 0, y: h}  // BL
        ];
    }

    // Normalize points (0-1) for UI rendering
    return points.map(p => ({
        x: p.x / state.cropState.imgWidth,
        y: p.y / state.cropState.imgHeight
    }));
}

function sortPoints(points) {
    // Sort logic to ensure TL, TR, BR, BL order
    // Sum of x+y is smallest for TL, largest for BR
    // Diff of y-x is smallest for TR, largest for BL
    
    points.sort((a, b) => (a.y - b.y)); // Sort by Y first
    
    // Top two points
    let top = points.slice(0, 2).sort((a, b) => a.x - b.x);
    let tl = top[0];
    let tr = top[1];
    
    // Bottom two points
    let bottom = points.slice(2, 4).sort((a, b) => a.x - b.x);
    let bl = bottom[0];
    let br = bottom[1];
    
    return [tl, tr, br, bl];
}

function initCropOverlay() {
    const updateCanvasSize = () => {
        cropOverlay.width = cropImage.offsetWidth;
        cropOverlay.height = cropImage.offsetHeight;
        drawCropOverlay();
    };

    window.addEventListener('resize', updateCanvasSize);
    updateCanvasSize();

    // Event Listeners
    const handleStart = (e) => {
        e.preventDefault();
        const {x, y} = getEventCoords(e);
        state.cropState.isDragging = getClosestPointIndex(x, y);
    };

    const handleMove = (e) => {
        e.preventDefault();
        if (state.cropState.isDragging === -1) return;

        const {x, y} = getEventCoords(e);
        state.cropState.points[state.cropState.isDragging] = {
            x: Math.max(0, Math.min(1, x / cropOverlay.width)),
            y: Math.max(0, Math.min(1, y / cropOverlay.height))
        };
        drawCropOverlay();
    };

    const handleEnd = (e) => {
        e.preventDefault();
        state.cropState.isDragging = -1;
    };

    cropOverlay.addEventListener('mousedown', handleStart);
    cropOverlay.addEventListener('mousemove', handleMove);
    cropOverlay.addEventListener('mouseup', handleEnd);
    cropOverlay.addEventListener('touchstart', handleStart, {passive: false});
    cropOverlay.addEventListener('touchmove', handleMove, {passive: false});
    cropOverlay.addEventListener('touchend', handleEnd);
}

function getEventCoords(e) {
    const rect = cropOverlay.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
        x: clientX - rect.left,
        y: clientY - rect.top
    };
}

function getClosestPointIndex(x, y) {
    const threshold = 30; // detection radius
    let minDist = Infinity;
    let index = -1;

    state.cropState.points.forEach((p, i) => {
        const px = p.x * cropOverlay.width;
        const py = p.y * cropOverlay.height;
        const dist = Math.hypot(px - x, py - y);
        if (dist < threshold && dist < minDist) {
            minDist = dist;
            index = i;
        }
    });
    return index;
}

function drawCropOverlay() {
    const ctx = cropOverlay.getContext('2d');
    const w = cropOverlay.width;
    const h = cropOverlay.height;
    const points = state.cropState.points.map(p => ({x: p.x * w, y: p.y * h}));

    ctx.clearRect(0, 0, w, h);

    // Draw Polygon
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    ctx.lineTo(points[1].x, points[1].y);
    ctx.lineTo(points[2].x, points[2].y);
    ctx.lineTo(points[3].x, points[3].y);
    ctx.closePath();
    
    ctx.strokeStyle = '#00ff00';
    ctx.lineWidth = 3;
    ctx.stroke();
    
    ctx.fillStyle = 'rgba(0, 255, 0, 0.2)';
    ctx.fill();

    // Draw Handles
    points.forEach(p => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.strokeStyle = '#00ff00';
        ctx.stroke();
    });
}

confirmCropBtn.addEventListener('click', () => {
    // Perform Warp Perspective
    const src = cv.imread(cropImage);
    const dst = new cv.Mat();
    
    const w = state.cropState.imgWidth;
    const h = state.cropState.imgHeight;

    // Source points (scaled back to original size)
    const srcTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
        state.cropState.points[0].x * w, state.cropState.points[0].y * h,
        state.cropState.points[1].x * w, state.cropState.points[1].y * h,
        state.cropState.points[2].x * w, state.cropState.points[2].y * h,
        state.cropState.points[3].x * w, state.cropState.points[3].y * h
    ]);

    // Destination points (Rectangular)
    // Calculate new width/height based on max side lengths to minimize distortion
    const widthTop = Math.hypot((state.cropState.points[1].x - state.cropState.points[0].x) * w, (state.cropState.points[1].y - state.cropState.points[0].y) * h);
    const widthBottom = Math.hypot((state.cropState.points[2].x - state.cropState.points[3].x) * w, (state.cropState.points[2].y - state.cropState.points[3].y) * h);
    const heightLeft = Math.hypot((state.cropState.points[3].x - state.cropState.points[0].x) * w, (state.cropState.points[3].y - state.cropState.points[0].y) * h);
    const heightRight = Math.hypot((state.cropState.points[2].x - state.cropState.points[1].x) * w, (state.cropState.points[2].y - state.cropState.points[1].y) * h);

    const maxWidth = Math.max(widthTop, widthBottom);
    const maxHeight = Math.max(heightLeft, heightRight);

    const dstTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
        0, 0,
        maxWidth, 0,
        maxWidth, maxHeight,
        0, maxHeight
    ]);

    const M = cv.getPerspectiveTransform(srcTri, dstTri);
    cv.warpPerspective(src, dst, M, new cv.Size(maxWidth, maxHeight), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar());

    // Show result on a temp canvas to get dataURL
    cv.imshow('capture-canvas', dst); // Reuse capture canvas
    const finalDataUrl = captureCanvas.toDataURL('image/jpeg', 0.9);

    // Cleanup
    src.delete(); dst.delete(); srcTri.delete(); dstTri.delete(); M.delete();

    // Add to gallery
    addPage(finalDataUrl);
    
    // Reset UI
    cropSection.classList.add('hidden');
    cropSection.classList.remove('flex');
    cameraSection.classList.remove('hidden');
    gallerySection.classList.remove('hidden');
});

cancelCropBtn.addEventListener('click', () => {
    // Skip crop, use original
    addPage(cropImage.src);
    cropSection.classList.add('hidden');
    cropSection.classList.remove('flex');
    cameraSection.classList.remove('hidden');
    gallerySection.classList.remove('hidden');
});

// --- Gallery & Editor Logic ---

function addPage(dataUrl) {
    const id = Date.now().toString();
    const page = {
        id: id,
        originalDataUrl: dataUrl,
        currentDataUrl: dataUrl,
        edits: {
            brightness: 0,
            contrast: 0,
            filter: 'original'
        }
    };
    
    state.pages.push(page);
    renderGallery();
}

function renderGallery() {
    pagesContainer.innerHTML = '';
    pageCountSpan.textContent = state.pages.length;
    downloadPdfBtn.disabled = state.pages.length === 0;

    state.pages.forEach((page, index) => {
        const div = document.createElement('div');
        div.className = 'relative group aspect-[3/4] bg-gray-200 dark:bg-gray-700 rounded overflow-hidden shadow-sm hover:shadow-md transition-shadow border border-transparent dark:border-gray-600';
        
        div.innerHTML = `
            <img src="${page.currentDataUrl}" class="w-full h-full object-cover">
            <div class="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                <button onclick="editPage('${page.id}')" class="bg-blue-500 text-white p-2 rounded-full hover:bg-blue-600" title="Editar">
                    <i class="fas fa-edit"></i>
                </button>
                <button onclick="deletePage('${page.id}')" class="bg-red-500 text-white p-2 rounded-full hover:bg-red-600" title="Excluir">
                    <i class="fas fa-trash"></i>
                </button>
            </div>
            <div class="absolute bottom-0 left-0 bg-black/60 text-white text-xs px-2 py-1 rounded-tr">
                Pág ${index + 1}
            </div>
        `;
        pagesContainer.appendChild(div);
    });
}

window.deletePage = (id) => {
    if (confirm('Tem certeza que deseja excluir esta página?')) {
        state.pages = state.pages.filter(p => p.id !== id);
        renderGallery();
    }
};

window.editPage = (id) => {
    const page = state.pages.find(p => p.id === id);
    if (!page) return;

    state.editingId = id;
    
    // Set UI values
    brightnessRange.value = page.edits.brightness;
    contrastRange.value = page.edits.contrast;
    setActiveFilter(page.edits.filter);
    
    // Show editor
    cameraSection.classList.add('hidden');
    gallerySection.classList.add('hidden');
    editorSection.classList.remove('hidden');
    editorSection.classList.add('flex');

    updateEditPreview();
};

function setActiveFilter(filterName) {
    filterBtns.forEach(btn => {
        if (btn.dataset.filter === filterName) {
            btn.classList.remove('bg-white', 'text-gray-700', 'dark:bg-gray-700', 'dark:text-gray-300');
            btn.classList.add('bg-blue-50', 'text-blue-700', 'dark:bg-blue-900', 'dark:text-blue-200', 'font-medium');
        } else {
            btn.classList.add('bg-white', 'text-gray-700', 'dark:bg-gray-700', 'dark:text-gray-300');
            btn.classList.remove('bg-blue-50', 'text-blue-700', 'dark:bg-blue-900', 'dark:text-blue-200', 'font-medium');
        }
    });
}

filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        setActiveFilter(btn.dataset.filter);
        updateEditPreview();
    });
});

brightnessRange.addEventListener('input', updateEditPreview);
contrastRange.addEventListener('input', updateEditPreview);

// Auto Enhance
autoEnhanceBtn.addEventListener('click', () => {
    // Set optimal values for documents
    brightnessRange.value = 10;
    contrastRange.value = 40;
    setActiveFilter('bw'); // High contrast Black & White
    updateEditPreview();
});

async function updateEditPreview() {
    const page = state.pages.find(p => p.id === state.editingId);
    if (!page) return;

    const brightness = parseInt(brightnessRange.value);
    const contrast = parseInt(contrastRange.value);
    const filter = document.querySelector('.filter-btn.font-medium').dataset.filter;

    const processedDataUrl = await processImage(page.originalDataUrl, brightness, contrast, filter);
    editPreview.src = processedDataUrl;
}

function processImage(dataUrl, brightness, contrast, filter) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);

            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const data = imageData.data;

            const contrastFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));

            for (let i = 0; i < data.length; i += 4) {
                let r = data[i];
                let g = data[i + 1];
                let b = data[i + 2];

                // Apply Brightness
                r += brightness;
                g += brightness;
                b += brightness;

                // Apply Contrast
                r = contrastFactor * (r - 128) + 128;
                g = contrastFactor * (g - 128) + 128;
                b = contrastFactor * (b - 128) + 128;

                // Clamp
                r = Math.min(255, Math.max(0, r));
                g = Math.min(255, Math.max(0, g));
                b = Math.min(255, Math.max(0, b));

                // Apply Filters
                if (filter === 'grayscale' || filter === 'bw') {
                    const avg = (r + g + b) / 3;
                    if (filter === 'bw') {
                        // High contrast B&W (Threshold)
                        const val = avg > 140 ? 255 : 0; // Slightly higher threshold for cleaner docs
                        r = g = b = val;
                    } else {
                        r = g = b = avg;
                    }
                }

                data[i] = r;
                data[i + 1] = g;
                data[i + 2] = b;
            }

            ctx.putImageData(imageData, 0, 0);
            resolve(canvas.toDataURL('image/jpeg', 0.9));
        };
        img.src = dataUrl;
    });
}

saveEditBtn.addEventListener('click', () => {
    const page = state.pages.find(p => p.id === state.editingId);
    if (page) {
        page.currentDataUrl = editPreview.src;
        page.edits.brightness = parseInt(brightnessRange.value);
        page.edits.contrast = parseInt(contrastRange.value);
        page.edits.filter = document.querySelector('.filter-btn.font-medium').dataset.filter;
        renderGallery();
    }
    closeEditor();
});

cancelEditBtn.addEventListener('click', closeEditor);

function closeEditor() {
    state.editingId = null;
    editorSection.classList.add('hidden');
    editorSection.classList.remove('flex');
    cameraSection.classList.remove('hidden');
    gallerySection.classList.remove('hidden');
}

// Generate PDF
downloadPdfBtn.addEventListener('click', async () => {
    if (state.pages.length === 0) return;

    const { jsPDF } = window.jspdf;
    // Initialize with the orientation of the first page to avoid default page mismatch if possible,
    // but we will manage pages manually.
    const doc = new jsPDF({
        orientation: 'p', // Default, will be adjusted per page
        unit: 'mm',
        format: 'a4'
    });
    
    // Remove the default initial page so we can add our own with correct settings
    doc.deletePage(1);

    for (let i = 0; i < state.pages.length; i++) {
        const page = state.pages[i];
        
        // Determine orientation based on image dimensions
        const img = new Image();
        img.src = page.currentDataUrl;
        await new Promise(r => img.onload = r); // Wait for dimensions

        const isLandscape = img.width > img.height;
        const orientation = isLandscape ? 'l' : 'p';
        
        doc.addPage('a4', orientation);

        const pdfWidth = doc.internal.pageSize.getWidth();
        const pdfHeight = doc.internal.pageSize.getHeight();

        doc.addImage(page.currentDataUrl, 'JPEG', 0, 0, pdfWidth, pdfHeight);
    }

    doc.save('documento-scan.pdf');
});

// Start camera on load
window.addEventListener('load', initCamera);
