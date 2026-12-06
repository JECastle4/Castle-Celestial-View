"""Response models for the solar and lunar eclipse visibility-map endpoint (issues #245, #323)."""
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

MapStatus = Literal["ready", "not_eclipse", "unsupported"]
LayerName = Literal[
    "central_line", "northern_limit", "southern_limit",
    "umbral_path", "partial_envelope", "greatest_eclipse",
    "lunar_any_visible", "lunar_all_visible", "lunar_umbral_visible",
    "lunar_totality_visible", "moonrise_moonset_at_contacts", "sublunar_track",
]
LayerReason = Literal[
    "no_central_path", "no_umbra", "limit_not_reached",
    "no_umbral_phase", "no_totality", "never_visible", "no_common_visibility",
]
ContactName = Literal["p1", "u1", "u2", "u3", "u4", "p4"]


class LonLat(BaseModel):
    """Geographic position in degrees (EPSG:4326)."""
    lon: float
    lat: float


class VisibilityEvent(BaseModel):  # pylint: disable=too-many-instance-attributes
    """Event summary. Fields are null when the event cannot be described.

    For a lunar event ``greatest_eclipse`` is the sub-lunar point (Moon at the zenith)
    at greatest eclipse, and the magnitudes, gamma and contacts are filled in.
    """
    event_id: str = Field(examples=["solar-2024-04-08", "lunar-2025-09-07"])
    kind: Literal["solar", "lunar"] = "solar"
    syzygy_utc: Optional[str] = Field(None, description="New or full moon instant, ISO 8601 UTC")
    global_eclipse_type: Optional[
        Literal["TOTAL", "ANNULAR", "PARTIAL", "HYBRID", "PENUMBRAL", "NONE"]] = None
    maximum_phase: Optional[Literal["TOTAL", "ANNULAR", "PARTIAL", "PENUMBRAL", "NONE"]] = None
    central: Optional[bool] = None
    greatest_eclipse_utc: Optional[str] = None
    greatest_eclipse: Optional[LonLat] = None
    umbral_magnitude: Optional[float] = None
    penumbral_magnitude: Optional[float] = None
    gamma: Optional[float] = None
    contacts: Optional[dict[ContactName, Optional[str]]] = Field(
        None, description="Lunar contact instants (ISO 8601 UTC); null where a contact does not occur")


class HorizonModelInfo(BaseModel):
    """Lunar visibility assumptions: what 'Moon above the horizon' means."""
    shadow_model: str
    horizon: Literal["moon_centre_geometric"]
    refraction: Literal["none"]
    limb_profile: Literal["none"]


class TimeModelInfo(BaseModel):
    """Ephemeris and Delta T metadata used for the geometry."""
    ephemeris: str
    ephemeris_sha256: str
    delta_t_seconds: float
    delta_t_source: Literal["observed", "predicted", "historical_model"]
    delta_t_uncertainty_seconds: float
    delta_t_model: str
    supported_start: str
    supported_end: str


class LayerAvailability(BaseModel):
    """Whether a layer has features; ``reason`` explains an absent layer."""
    layer: LayerName
    available: bool
    reason: Optional[LayerReason] = None


class ViewHints(BaseModel):
    """Suggested framing; ``extents`` are [west, south, east, north] boxes."""
    focus: Optional[LonLat] = None
    extents: list[list[float]]
    polar: Optional[Literal["north", "south"]] = None
    contains_north_pole: bool = False
    contains_south_pole: bool = False


class MapWarning(BaseModel):
    """Machine-readable warning; clients localise by ``code``."""
    code: str
    detail: dict[str, Any] = Field(default_factory=dict)


class GeoJSONGeometry(BaseModel):
    """GeoJSON geometry with [longitude, latitude] coordinates."""
    type: Literal["Point", "LineString", "MultiLineString", "Polygon", "MultiPolygon"]
    coordinates: list[Any]


class FeatureProperties(BaseModel):
    """Properties common to every feature; ``layer`` selects the styling."""
    layer: LayerName
    side: Optional[Literal["left", "right"]] = Field(
        None, description="Side of the shadow's direction of motion (limit layers only)")
    time_utc: Optional[str] = Field(
        None, description="Greatest-eclipse instant, or the contact instant for lunar features")
    central: Optional[bool] = None
    contact: Optional[ContactName] = Field(
        None, description="Lunar contact a feature belongs to (horizon lines, track markers)")


class VisibilityFeature(BaseModel):
    """GeoJSON Feature."""
    type: Literal["Feature"] = "Feature"
    geometry: GeoJSONGeometry
    properties: FeatureProperties


class VisibilityFeatureCollection(BaseModel):
    """GeoJSON FeatureCollection (EPSG:4326)."""
    type: Literal["FeatureCollection"] = "FeatureCollection"
    features: list[VisibilityFeature]


class VisibilitySummary(BaseModel):
    """Numeric facts for the text panel; null where not applicable."""
    central_path_length_km: Optional[float] = None
    central_interval_utc: Optional[list[str]] = None
    hybrid_sequence: Optional[str] = None
    size_ratio: Optional[float] = None


class EclipseVisibilityMapResponse(BaseModel):
    """Visibility-map contract. ``geometry`` is null unless ``map_status`` is ready."""
    schema_version: Literal[1] = 1
    map_status: MapStatus
    unsupported_reason: Optional[Literal["before_supported_range", "after_supported_range"]] = None
    revision: str
    geometry_revision: str
    event: VisibilityEvent
    time_model: Optional[TimeModelInfo] = None
    horizon_model: Optional[HorizonModelInfo] = Field(
        None, description="Lunar events only: horizon, refraction and shadow-model assumptions")
    layers: list[LayerAvailability] = Field(default_factory=list)
    view_hints: Optional[ViewHints] = None
    summary: Optional[VisibilitySummary] = None
    warnings: list[MapWarning] = Field(default_factory=list)
    geometry: Optional[VisibilityFeatureCollection] = None
