from library.qa16_probe import qa16_value
result = qa16_value(42)
# 计划 16 的负例仅在临时工作区启用，避免干扰正常诊断。
# bad = qa16_value("oops").missing_member
