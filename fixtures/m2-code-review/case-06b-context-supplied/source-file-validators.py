def validate_filename(name):
    if "/" in name:
        raise ValueError("invalid file name")
    return name
