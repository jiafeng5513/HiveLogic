from library.qa16_probe import qa16_value
result = qa16_value(42)
bad = qa16_value("oops").missing_member
