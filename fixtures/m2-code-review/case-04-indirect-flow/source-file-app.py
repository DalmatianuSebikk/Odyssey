import os


def handle_upload(request):
    name = request["name"]
    command = "convert " + name
    os.system(command)
