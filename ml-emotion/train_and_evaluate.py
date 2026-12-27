from pathlib import Path
import json

import joblib
import pandas as pd
from sklearn.feature_extraction.text import CountVectorizer
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix
from sklearn.model_selection import train_test_split
from sklearn.naive_bayes import MultinomialNB

BASE = Path(__file__).resolve().parent
DATA = BASE / "messages.csv"

if not DATA.exists():
    raise FileNotFoundError(f"فایل داده پیدا نشد: {DATA}")

df = pd.read_csv(DATA, encoding="utf-8-sig")
required = {"text", "label"}
if not required.issubset(df.columns):
    raise ValueError("ستون‌های فایل باید دقیقاً شامل text و label باشند.")

df = df.dropna(subset=["text", "label"]).copy()
df["text"] = df["text"].astype(str).str.strip()
df["label"] = df["label"].astype(str).str.strip()
df = df[(df["text"] != "") & (df["label"] != "")]

print("تعداد پیام‌ها:", len(df))
print("\nتعداد هر برچسب:")
print(df["label"].value_counts())

X_train, X_test, y_train, y_test = train_test_split(
    df["text"],
    df["label"],
    test_size=0.25,
    random_state=42,
    stratify=df["label"],
)

vectorizer = CountVectorizer(ngram_range=(1, 2))
X_train_vec = vectorizer.fit_transform(X_train)
X_test_vec = vectorizer.transform(X_test)

model = MultinomialNB()
model.fit(X_train_vec, y_train)
predictions = model.predict(X_test_vec)

accuracy = accuracy_score(y_test, predictions)
report = classification_report(y_test, predictions, zero_division=0)
labels = sorted(df["label"].unique())
matrix = confusion_matrix(y_test, predictions, labels=labels)

print(f"\nتعداد آموزش: {len(X_train)}")
print(f"تعداد آزمون: {len(X_test)}")
print(f"دقت آزمون: {accuracy:.2%}")
print("\nگزارش ارزیابی:")
print(report)
print("ترتیب برچسب‌های ماتریس:", labels)
print("ماتریس درهم‌ریختگی:")
print(matrix)

# Keep the previously uploaded model files unchanged.
joblib.dump(model, BASE / "mana_emotion_model_retrained.pkl")
joblib.dump(vectorizer, BASE / "mana_emotion_vectorizer_retrained.pkl")

results = {
    "dataset_rows": int(len(df)),
    "train_rows": int(len(X_train)),
    "test_rows": int(len(X_test)),
    "accuracy": float(accuracy),
    "labels": labels,
    "classification_report": classification_report(
        y_test, predictions, output_dict=True, zero_division=0
    ),
    "confusion_matrix": matrix.tolist(),
}
(BASE / "evaluation_results.json").write_text(
    json.dumps(results, ensure_ascii=False, indent=2),
    encoding="utf-8",
)

print("\nفایل‌های مدل بازآموزی‌شده و گزارش ارزیابی ذخیره شدند.")
