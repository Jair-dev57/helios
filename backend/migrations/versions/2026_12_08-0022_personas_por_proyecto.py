"""personas por proyecto

Un desarrollador ve solo los proyectos a los que un gerente lo asigno (espacio_miembros); la columna
proyectos.acceso queda sin uso. Para que nadie pierda el trabajo que ya tiene, entran a cada proyecto las
personas con tareas en el y quien lo creo.

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-08 01:00:00

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = '0022'
down_revision: Union[str, Sequence[str], None] = '0021'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.execute(
        "INSERT INTO espacio_miembros (proyecto_id, usuario_id) "
        "SELECT t.proyecto_id, t.usuario_asignado_id FROM tareas t "
        "JOIN proyectos p ON p.id = t.proyecto_id AND p.tipo = 'proyecto' "
        "WHERE t.usuario_asignado_id IS NOT NULL "
        "UNION SELECT id, usuario_id FROM proyectos WHERE tipo = 'proyecto' AND usuario_id IS NOT NULL "
        "ON CONFLICT DO NOTHING"
    )


def downgrade() -> None:
    """Downgrade schema (las personas agregadas se conservan)."""
