import { useState, useRef } from "react";
import "./App.css";

const API = "";

const DESIGN_OPTIONS = [
  {
    id: "corporate_blue",
    label: "Corporate Blue",
    description: "Deep blue + warm amber on white — conservative and trustworthy.",
    swatches: ["#1A3C6E", "#4A7AB5", "#E8A838", "#FFFFFF"],
  },
  {
    id: "warm_earth",
    label: "Warm Earth",
    description: "Chocolate, terracotta, olive on sand — earthy and editorial.",
    swatches: ["#5C3D2E", "#C1694F", "#6B7B3A", "#FFF8F0"],
  },
];

function App() {
  const [jsonText, setJsonText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [slides, setSlides] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [showDesignModal, setShowDesignModal] = useState(false);
  const [pendingSalesPpt, setPendingSalesPpt] = useState(null);
  const fileRef = useRef(null);

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => setJsonText(ev.target.result);
    reader.readAsText(file);
  };

  const handleGenerateClick = () => {
    setError(null);

    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      setError("Invalid JSON. Please check your input.");
      return;
    }

    const salesPpt = parsed.sales_ppt ?? parsed;
    setPendingSalesPpt(salesPpt);
    setShowDesignModal(true);
  };

  const handleConfirmDesign = async (designName) => {
    setShowDesignModal(false);
    setResult(null);
    setSlides(null);
    setLoading(true);
    try {
      const res = await fetch(`${API}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sales_ppt: pendingSalesPpt,
          design_name: designName,
        }),
      });
      if (!res.ok) {
        const detail = await res.json().catch(() => ({}));
        throw new Error(detail.detail || `Server error ${res.status}`);
      }
      const data = await res.json();
      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setPendingSalesPpt(null);
    }
  };

  const handleCancelDesign = () => {
    setShowDesignModal(false);
    setPendingSalesPpt(null);
  };

  const handlePreview = async () => {
    if (!result?.filename) return;
    setPreviewLoading(true);
    setSlides(null);
    try {
      const res = await fetch(`${API}/preview/${result.filename}`);
      if (!res.ok) throw new Error(`Preview failed: ${res.status}`);
      const data = await res.json();
      setSlides(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setPreviewLoading(false);
    }
  };

  return (
    <div className="app">
      <header>
        <h1>PPT Agent</h1>
        <p className="subtitle">
          Upload your research agent JSON to generate a branded sales deck.
        </p>
      </header>

      <main>
        <section className="input-section">
          <div className="input-header">
            <label htmlFor="json-input">Sales PPT JSON</label>
            <div className="input-actions">
              <input
                ref={fileRef}
                type="file"
                accept=".json"
                onChange={handleFileUpload}
                hidden
              />
              <button
                className="btn-secondary"
                onClick={() => fileRef.current?.click()}
              >
                Upload File
              </button>
            </div>
          </div>
          <textarea
            id="json-input"
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            placeholder='Paste your sales_ppt JSON here or click "Upload File"...'
            rows={14}
            spellCheck={false}
          />

          <button
            className="btn-primary"
            onClick={handleGenerateClick}
            disabled={loading || !jsonText.trim()}
          >
            {loading ? "Generating..." : "Generate Deck"}
          </button>

          {error && <p className="error">{error}</p>}
        </section>

        {showDesignModal && (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="design-modal-title"
            onClick={handleCancelDesign}
          >
            <div
              className="modal-card"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id="design-modal-title">Choose a design</h2>
              <p className="modal-sub">
                The deck will be built with the design you pick below.
              </p>

              <div className="design-grid">
                {DESIGN_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    className="design-card"
                    onClick={() => handleConfirmDesign(opt.id)}
                  >
                    <div className="design-swatches">
                      {opt.swatches.map((c) => (
                        <span
                          key={c}
                          className="swatch"
                          style={{ background: c }}
                        />
                      ))}
                    </div>
                    <div className="design-label">{opt.label}</div>
                    <div className="design-desc">{opt.description}</div>
                  </button>
                ))}
              </div>

              <div className="modal-actions">
                <button className="btn-secondary" onClick={handleCancelDesign}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {result && (
          <section className="result-section">
            <p className="success">{result.message}</p>
            <div className="result-actions">
              <a
                className="btn-primary"
                href={`${API}/download/${result.filename}`}
                download
              >
                Download .pptx
              </a>
              <button
                className="btn-secondary"
                onClick={handlePreview}
                disabled={previewLoading}
              >
                {previewLoading ? "Loading Preview..." : "Preview Slides"}
              </button>
            </div>
          </section>
        )}

        {slides && (
          <section className="preview-section">
            <h2>Slide Preview</h2>
            <div className="slides-grid">
              {slides.map((slide) => (
                <div key={slide.position} className="slide-card">
                  <div className="slide-number">{slide.position}</div>
                  <h3>{slide.title}</h3>
                  {slide.texts.length > 0 && (
                    <ul>
                      {slide.texts.map((t, i) => (
                        <li key={i}>{t}</li>
                      ))}
                    </ul>
                  )}
                  {slide.has_image && (
                    <span className="image-badge">Has Image</span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

export default App;
