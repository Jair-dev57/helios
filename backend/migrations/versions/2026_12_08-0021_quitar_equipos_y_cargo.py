"""quitar equipos y cargo

Solo hay dos roles: Gerente (usuarios.es_administrador, acceso total) y Desarrollador.

- Los proyectos que veia un equipo pasan a «personas elegidas» con sus miembros (o a «todos» si el equipo
  era abierto), para que no queden a la vista de quien antes no los veia.
- Los enlaces publicos a archivos de equipos vencen: nadie podria revocarlos desde la app.
- Se borran equipo_secciones, acceso_basico y usuarios.cargo. Los espacios de equipo y sus archivos se
  conservan en la base, sin mostrarse.

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-08 00:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0021'
down_revision: Union[str, Sequence[str], None] = '0020'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.execute(
        "INSERT INTO espacio_miembros (proyecto_id, usuario_id) "
        "SELECT p.id, m.usuario_id FROM proyectos p "
        "JOIN proyectos a ON a.id = p.area_id AND NOT a.abierto "
        "JOIN espacio_miembros m ON m.proyecto_id = a.id "
        "WHERE p.acceso = 'equipo' ON CONFLICT DO NOTHING"
    )
    op.execute(
        "UPDATE proyectos p SET acceso = 'personas' FROM proyectos a "
        "WHERE p.acceso = 'equipo' AND a.id = p.area_id AND NOT a.abierto"
    )
    op.execute("UPDATE proyectos SET acceso = 'todos' WHERE acceso = 'equipo'")
    op.execute(
        "UPDATE enlaces_compartidos SET expira_at = now() "
        "WHERE proyecto_id IN (SELECT id FROM proyectos WHERE tipo = 'equipo') "
        "AND (expira_at IS NULL OR expira_at > now())"
    )
    op.drop_table('acceso_basico')
    op.drop_table('equipo_secciones')
    op.drop_column('usuarios', 'cargo')


def downgrade() -> None:
    """Downgrade schema (vuelve la estructura, vacia)."""
    op.add_column('usuarios', sa.Column('cargo', sa.String(length=100), nullable=True))
    op.create_table(
        'equipo_secciones',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('equipo_id', sa.Integer(), sa.ForeignKey('proyectos.id', ondelete='CASCADE'), nullable=False, index=True),
        sa.Column('seccion', sa.String(length=50), nullable=False),
        sa.UniqueConstraint('equipo_id', 'seccion', name='equipo_secciones_equipo_seccion_key'),
    )
    op.create_table('acceso_basico', sa.Column('seccion', sa.String(length=50), primary_key=True))
