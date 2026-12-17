import random
import sqlite3
import pickle
import threading
import numpy as np

from pathlib import Path
from datetime import datetime
from flask import Flask, jsonify, render_template, request
from sklearn.metrics import silhouette_score

from climate import climate_bp
from data_gen import generate_batch, random_batch_size

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "meteo.db"
MODEL_PATH = BASE_DIR / "model.pkl"

app = Flask(__name__)
app.register_blueprint(climate_bp, url_prefix="/api")

training_lock = threading.Lock()


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def add_new_batch(n=None):
    if n is None:
        n = random_batch_size()

    rows = generate_batch(n)
    conn = get_db()
    conn.executemany(
        "INSERT INTO history (Temperature, Humidity) VALUES (?, ?)",
        rows
    )
    conn.commit()
    conn.close()
    return rows


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/train", methods=["POST"])
def train():
    if not training_lock.acquire(blocking=False):
        return jsonify({"error": "Обучение уже выполняется"}), 409

    try:
        if not MODEL_PATH.exists():
            return jsonify({"error": "Модель не найдена"}), 500

        rows = add_new_batch()
        X = np.array(rows, dtype=float)

        with open(MODEL_PATH, "rb") as f:
            payload = pickle.load(f)

        model = payload["model"]
        version = payload["version"] + 1

        model.partial_fit(X)

        labels = model.predict(X)
        inertia = float(model.inertia_)

        silhouette = None
        if 2 <= len(set(labels)) < len(X):
            silhouette = float(silhouette_score(X, labels))

        with open(MODEL_PATH, "wb") as f:
            pickle.dump(
                {"model": model, "version": version}, f
            )

        conn = get_db()
        conn.execute(
            """INSERT INTO training_logs
            (timestamp, model_version, status, inertia, silhouette)
            VALUES (?, ?, ?, ?, ?)""",
            (
                datetime.now().isoformat(),
                str(version),
                "success",
                inertia,
                silhouette
            )
        )
        conn.commit()
        conn.close()

        return jsonify({
            "status": "success",
            "version": version,
            "samples": len(rows),
            "inertia": inertia,
            "silhouette": silhouette
        })

    except Exception as e:
        return jsonify({"error": str(e)}), 500

    finally:
        training_lock.release()


@app.route("/api/training_logs", methods=["GET"])
def training_logs():
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM training_logs ORDER BY id DESC"
    ).fetchall()
    conn.close()

    return jsonify([dict(row) for row in rows])


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
