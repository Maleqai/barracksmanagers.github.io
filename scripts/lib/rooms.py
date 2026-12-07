"""Helpers over modules/roster/rooms.json (built from data/roster.csv)."""


def room_to_floor(rooms_data):
    """{"106": "Floor 1", ...} for every room on the roster."""
    return {room: floor["name"] for floor in rooms_data["floors"] for room in floor["rooms"]}
