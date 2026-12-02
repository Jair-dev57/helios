import os
from pathlib import Path

from dotenv import load_dotenv

# Ruta absoluta al .env en la raíz del backend
BASE_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(BASE_DIR / ".env")


class Settings:
    DATABASE_URL: str = os.getenv("DATABASE_URL")
    JWT_SECRET: str = os.getenv("JWT_SECRET", "cambiar_esta_clave_en_produccion")
    JWT_EXPIRATION_MINUTES: int = int(os.getenv("JWT_EXPIRATION_MINUTES", 30))
    OPENAI_API_KEY: str = os.getenv("OPENAI_API_KEY")
    # Chat con IA sobre los documentos: modelo barato, respuesta corta y tope diario por usuario
    OPENAI_MODELO_CHAT: str = os.getenv("OPENAI_MODELO_CHAT", "gpt-4o-mini")
    IA_CONSULTAS_DIARIAS: int = int(os.getenv("IA_CONSULTAS_DIARIAS", 50))
    # Copias de seguridad automaticas (base de datos + archivos subidos), una vez al dia
    RESPALDOS_ACTIVOS: bool = os.getenv("RESPALDOS_ACTIVOS", "true").lower() == "true"
    RESPALDOS_HORA: int = int(os.getenv("RESPALDOS_HORA", 2))  # hora local del servidor, 0-23
    RESPALDOS_RETENCION_DIAS: int = int(os.getenv("RESPALDOS_RETENCION_DIAS", 14))
    RESPALDOS_DIR: str = os.getenv("RESPALDOS_DIR", str(BASE_DIR / "respaldos"))
    # Origenes del frontend separados por coma, ej: https://helios.midominio.com
    CORS_ORIGINS: list[str] = os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")
    DEBUG: bool = os.getenv("DEBUG", "false").lower() == "true"

    def validar(self) -> None:
        faltantes = [
            nombre for nombre in ("DATABASE_URL", "JWT_SECRET", "OPENAI_API_KEY")
            if not getattr(self, nombre)
        ]
        if faltantes:
            raise RuntimeError(
                f"Faltan variables de entorno: {', '.join(faltantes)}. "
                f"Verifica que exista {BASE_DIR / '.env'}"
            )


settings = Settings()
settings.validar()